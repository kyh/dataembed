/**
 * Object metadata: list, read (with attributes and views), create on the managed source,
 * update, delete and reorder. Creating runs DDL (a new table); deleting a managed object drops
 * its table, while deleting an imported one only stops exposing it.
 */
import type {
  CreateObjectInput,
  ObjectWithSchema,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { and, asc, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import {
  attribute,
  crmObject,
  dataSource,
  recordEvent,
  recordValue,
  recordWriteIntent,
} from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { nameKey } from "@repo/contract/workspace/display-name";

import type { KeyCheck, ObjectBinding } from "../datasource/adapter";
import { DataSourceError } from "../datasource/errors";
import { mapAttributeType, pgTypeInfo } from "../datasource/postgres/type-map";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, assertScope } from "../workspace/workspace-context";
import { adapterForDataSource } from "./adapters";
import { scheduleSweep } from "./bookkeeping-recovery";
import { ensureWorkspace, findManagedSource, loadWorkspaceObject } from "./bootstrap";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, notFound, toClientError } from "./errors";
import { createManagedObject, dropManagedObject, ManagedNameTakenError } from "./managed-objects";
import { objectNameKeysOf } from "./metadata-store";
import { NAME_INDEXES, objectNameTaken, storableLabel, violatesIndex } from "./names";
import type { ColumnAttributeRow } from "./metadata";
import { bindingOf, isColumnAttribute, loadObjectSchema, requireObjectRow } from "./metadata";
import type { SlugAttempt } from "./slugs";
import { createWithSlug } from "./slugs";
import { listViews } from "./views";

/** Every object of the workspace, in sidebar order (bootstrapping a brand-new workspace). */
export const listObjects = async (workspace: WorkspaceContext) => {
  assertScope(workspace, "schema:read");
  await ensureWorkspace(workspace.organizationId);
  const [rows, sources] = await Promise.all([
    db
      .select()
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt)),
    db
      .select({ accessMode: dataSource.accessMode, id: dataSource.id })
      .from(dataSource)
      .where(eq(dataSource.organizationId, workspace.organizationId)),
  ]);
  const accessModes = new Map(sources.map((source) => [source.id, source]));
  return {
    objects: rows.flatMap((row) => {
      const source = accessModes.get(row.dataSourceId);
      return source ? [toCrmObject(row, source)] : [];
    }),
  };
};

/**
 * An object (by id or slug) with its attributes and views. A workspace's first read bootstraps
 * it (see `loadWorkspaceObject`), so a deep link to a default object works on the first load.
 */
export const getObject = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<ObjectWithSchema> => {
  assertScope(workspace, "schema:read");
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadWorkspaceObject(workspace.organizationId, ref);
  return {
    attributes: attributes.map(toAttribute),
    object: toCrmObject(object, source),
    views: await listViews(db, workspace.organizationId, object.id, attributes),
  };
};

/** Creates a custom object on the managed source: a table with id, timestamps and a Name. */
export const createObject = async (
  workspace: WorkspaceContext,
  input: CreateObjectInput,
): Promise<ObjectWithSchema> => {
  assertScope(workspace, "schema:write");
  await ensureWorkspace(workspace.organizationId);
  const source = await findManagedSource(db, workspace.organizationId);
  if (!source) {
    throw notFound("This workspace has no managed data source.");
  }
  const labelPlural = storableLabel(input.labelPlural, "An object's name");
  const labelSingular = storableLabel(input.labelSingular, "An object's singular name");
  // Checked before any DDL; the unique index decides a race with another create.
  const takenNames = await objectNameKeysOf(db, workspace.organizationId);
  if (takenNames.has(nameKey(labelPlural))) {
    throw objectNameTaken(labelPlural);
  }
  /** One attempt; `taken` when a concurrent create claimed the slug first. */
  const attempt = async (
    skipSlugs: ReadonlySet<string>,
  ): Promise<SlugAttempt<Awaited<ReturnType<typeof createManagedObject>>>> => {
    try {
      const result = await db.transaction((tx) =>
        createManagedObject(tx, {
          attributes: [{ isLabel: true, label: "Name", slug: "name", type: "text" }],
          createdBy: workspace.userId,
          description: input.description ?? null,
          icon: input.icon,
          labelPlural,
          labelSingular,
          skipSlugs,
          slug: input.slug,
          source,
        }),
      );
      return { result, taken: null };
    } catch (error) {
      if (error instanceof ManagedNameTakenError) {
        return { result: null, taken: error.slug };
      }
      throw error;
    }
  };
  // A derived slug that loses a race ("Projects" thrice at once) moves on to the next free one.
  const outcome = await createWithSlug(input.slug !== undefined, attempt);
  const created = outcome.result;
  if (!created) {
    throw conflict(`Another object already uses the slug "${outcome.taken ?? input.slug ?? ""}".`);
  }
  return {
    attributes: created.attributes.map(toAttribute),
    object: toCrmObject(created.object, source),
    views: await listViews(db, workspace.organizationId, created.object.id, created.attributes),
  };
};

/** Validates a designated key: column attributes of the object, by column name. */
const keyAttributes = (attributes: readonly AttributeRow[], primaryKey: readonly string[]) => {
  if (new Set(primaryKey).size !== primaryKey.length) {
    throw badRequest("Each key column can appear once.");
  }
  const columns = attributes.filter(isColumnAttribute);
  return primaryKey.map((column): ColumnAttributeRow => {
    const row = columns.find((candidate) => candidate.columnName === column);
    if (!row) {
      throw badRequest(`"${column}" is not a column of this object.`);
    }
    return row;
  });
};

const sameKey = (a: readonly string[] | null, b: readonly string[]) =>
  a !== null && a.length === b.length && a.every((column, index) => column === b[index]);

/** Whether overlay values or timeline events are stored under the object's record ids. */
const hasRecordData = async (executor: DbExecutor, organizationId: string, objectId: string) => {
  const [value] = await executor
    .select({ recordId: recordValue.recordId })
    .from(recordValue)
    .where(and(eq(recordValue.organizationId, organizationId), eq(recordValue.objectId, objectId)))
    .limit(1);
  if (value) {
    return true;
  }
  const [event] = await executor
    .select({ recordId: recordEvent.recordId })
    .from(recordEvent)
    .where(and(eq(recordEvent.organizationId, organizationId), eq(recordEvent.objectId, objectId)))
    .limit(1);
  return event !== undefined;
};

/** Whether writes of the object are still waiting to be booked (`record_write_intent`). */
const hasPendingWrites = async (executor: DbExecutor, organizationId: string, objectId: string) => {
  const [intent] = await executor
    .select({ writeId: recordWriteIntent.writeId })
    .from(recordWriteIntent)
    .where(
      and(
        eq(recordWriteIntent.organizationId, organizationId),
        eq(recordWriteIntent.objectId, objectId),
      ),
    )
    .limit(1);
  return intent !== undefined;
};

/**
 * Refuses to change the key of an object that has a key and record data under it (overlay
 * values, events, or writes still being recorded), which would attach to other records.
 */
const assertKeyChangeable = async (executor: DbExecutor, object: ObjectRow) => {
  if (object.primaryKey === null) {
    return;
  }
  if (await hasRecordData(executor, object.organizationId, object.id)) {
    throw conflict(
      "Field values and activity are stored under the current key; changing it would attach them to other records.",
    );
  }
  if (await hasPendingWrites(executor, object.organizationId, object.id)) {
    scheduleSweep(object.organizationId);
    throw conflict("Writes of this object are still being recorded; try again in a minute.");
  }
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** The adapter's key check, with a timeout reported as `timeoutMessage()`. */
const scanKey = async (
  source: DataSourceRow,
  binding: ObjectBinding,
  columns: string[],
  timeoutMessage: () => string,
): Promise<KeyCheck> => {
  try {
    return await adapterForDataSource(source).checkKey(binding, columns);
  } catch (error) {
    if (error instanceof DataSourceError && error.code === "timeout") {
      throw new ORPCError("GATEWAY_TIMEOUT", { cause: error, message: timeoutMessage() });
    }
    throw toClientError(error);
  }
};

/**
 * Checks a designated key against the live table: every row needs a value in each key column,
 * and no two rows may share one. BAD_REQUEST names the problem; a scan that runs out of time
 * says so instead of a bare timeout.
 */
const verifyKey = async (
  source: DataSourceRow,
  object: ObjectRow,
  attributes: readonly AttributeRow[],
  key: readonly ColumnAttributeRow[],
) => {
  const columns = key.map((row) => row.columnName);
  const names = columns.map((column) => `"${column}"`);
  const single = names.length === 1;
  const subject = single ? names.join("") : names.join(" + ");
  const check = await scanKey(source, bindingOf(object, attributes), columns, () => {
    const verb = single ? "is" : "are";
    return `Checking that ${subject} ${verb} unique took too long: the table may be too large to scan. Try again, or choose columns with a unique index.`;
  });
  if (check.duplicates > 0) {
    throw badRequest(
      `${subject} ${single ? "has" : "have"} ${plural(check.duplicates, "duplicate value")} — choose columns that are unique together.`,
    );
  }
  if (check.nulls > 0) {
    throw badRequest(
      `${subject} ${single ? "has" : "have"} ${plural(check.nulls, "empty value")} — a key needs a value in every row.`,
    );
  }
};

/**
 * The key an update designates, after its checks: only introspected objects take one; it must be
 * unique and non-null in the live table; and an object that already has a key keeps it once
 * overlay values or events are stored under its record ids (they would attach to other records),
 * checked here and again where the key changes (`updateObject`). Null when the update leaves the
 * key as it is.
 */
const designatedKey = async (
  workspace: WorkspaceContext,
  schema: { attributes: AttributeRow[]; dataSource: DataSourceRow; object: ObjectRow },
  primaryKey: readonly string[] | undefined,
) => {
  const { attributes, object } = schema;
  if (!primaryKey || sameKey(object.primaryKey, primaryKey)) {
    return null;
  }
  assertAdmin(workspace, "change an object's key");
  if (object.origin !== "introspected") {
    throw badRequest("Only imported tables and views can have their key changed.");
  }
  const key = keyAttributes(attributes, primaryKey);
  await assertKeyChangeable(db, object);
  await verifyKey(schema.dataSource, object, attributes, key);
  return key;
};

/**
 * Locks the object's row against record writes for the rest of `tx` and checks again that its
 * key may change: every intent's INSERT and every booking locks the row (`FOR KEY SHARE`) and
 * checks the key its write proved its records under, so each one either landed before this check
 * (and is seen by it) or waits for this transaction and then finds the key changed (its write
 * fails, nothing saved). Writes made while the key scan ran are caught here.
 */
const lockForKeyChange = async (tx: DbTransaction, object: ObjectRow) => {
  await tx.execute(
    sql`SELECT 1 FROM public.object WHERE organization_id = ${object.organizationId} AND id = ${object.id}::uuid FOR UPDATE`,
  );
  await assertKeyChangeable(tx, object);
};

export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  assertScope(workspace, "schema:write");
  const schema = await loadObjectSchema(db, workspace.organizationId, input.id);
  const { attributes, dataSource: source, object } = schema;
  if (
    input.labelAttributeId &&
    !attributes.some((candidate) => candidate.id === input.labelAttributeId)
  ) {
    throw badRequest("The label must be one of this object's attributes.");
  }
  const key = await designatedKey(workspace, schema, input.primaryKey);
  const labelPlural =
    input.labelPlural === undefined
      ? object.labelPlural
      : storableLabel(input.labelPlural, "An object's name");
  const labelSingular =
    input.labelSingular === undefined
      ? object.labelSingular
      : storableLabel(input.labelSingular, "An object's singular name");

  const renamed = async (tx: DbTransaction) => {
    if (key) {
      await lockForKeyChange(tx, object);
      const keyIds = key.map((row) => row.id);
      await tx
        .update(attribute)
        .set({ isPrimaryKey: inArray(attribute.id, keyIds) })
        .where(
          and(
            eq(attribute.organizationId, workspace.organizationId),
            eq(attribute.objectId, object.id),
          ),
        );
    }
    const [row] = await tx
      .update(crmObject)
      .set({
        description: input.description === undefined ? object.description : input.description,
        icon: input.icon ?? object.icon,
        labelAttributeId:
          input.labelAttributeId === undefined ? object.labelAttributeId : input.labelAttributeId,
        labelPlural,
        labelSingular,
        nameKey: nameKey(labelPlural),
        primaryKey: key ? key.map((keyRow) => keyRow.columnName) : object.primaryKey,
      })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      )
      .returning();
    return row;
  };
  let updated: ObjectRow | undefined;
  try {
    updated = await db.transaction(renamed);
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.object) ? objectNameTaken(labelPlural) : error;
  }
  if (!updated) {
    throw notFound("No such object in this workspace.");
  }
  return { object: toCrmObject(updated, source) };
};

/** Reference attributes on other objects that point at `objectId`. */
const referencesTo = (executor: DbExecutor, organizationId: string, objectId: string) =>
  executor
    .select()
    .from(attribute)
    .where(
      and(
        eq(attribute.organizationId, organizationId),
        eq(attribute.type, "record_reference"),
        ne(attribute.objectId, objectId),
        sql`${attribute.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    );

/** The type a connected column falls back to once its reference target is gone. */
const plainTypeOf = (row: AttributeRow) =>
  row.pgType && row.columnName
    ? mapAttributeType({
        isArray: row.isArray,
        kind: pgTypeInfo(row.pgType).kind,
        name: row.columnName,
        udt: row.pgType,
      })
    : "text";

/**
 * Deletes an object. A managed object's table is dropped, and so are managed reference columns
 * pointing at it — all in one DDL transaction, before any metadata changes, so a failure leaves
 * everything as it was. References on connected tables fall back to their plain type (the column
 * is the customer's). Views, overlay values and the timeline go with the object.
 */
export const deleteObject = async (workspace: WorkspaceContext, id: string) => {
  assertScope(workspace, "schema:write");
  assertAdmin(workspace, "delete objects");
  const object = await requireObjectRow(db, workspace.organizationId, id);
  const references = await referencesTo(db, workspace.organizationId, object.id);
  const referencingObjects = new Map(
    (references.length === 0
      ? []
      : await db
          .select()
          .from(crmObject)
          .where(
            and(
              eq(crmObject.organizationId, workspace.organizationId),
              inArray(
                crmObject.id,
                references.map((row) => row.objectId),
              ),
            ),
          )
    ).map((row) => [row.id, row]),
  );
  const managedReferences = references.filter(
    (row) => referencingObjects.get(row.objectId)?.origin === "managed",
  );
  if (object.origin === "managed") {
    // One DDL transaction: if it fails (a lock timeout), no table or column has changed.
    await dropManagedObject(
      object,
      managedReferences.flatMap((row) => {
        const owner = referencingObjects.get(row.objectId);
        return owner && row.columnName
          ? [{ column: row.columnName, table: owner.sourceTable }]
          : [];
      }),
    );
  }
  await db.transaction(async (tx) => {
    // The object's row first, before any of its children (attributes, a self-reference among
    // them): record bookkeeping locks parents before children too, so the two can't deadlock.
    await tx.execute(
      sql`SELECT 1 FROM public.object WHERE organization_id = ${workspace.organizationId} AND id = ${object.id}::uuid FOR UPDATE`,
    );
    const dropped = new Set(managedReferences.map((row) => row.id));
    if (dropped.size > 0) {
      await tx.delete(attribute).where(inArray(attribute.id, [...dropped]));
    }
    for (const row of references.filter((candidate) => !dropped.has(candidate.id))) {
      await tx
        .update(attribute)
        .set({ config: {}, type: plainTypeOf(row) })
        .where(eq(attribute.id, row.id));
    }
    await tx
      .delete(crmObject)
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      );
  });
  return { deleted: true };
};

/** Sets sidebar order: `ids[i]` gets position `i`. Every id must be an object of the workspace. */
export const reorderObjects = async (workspace: WorkspaceContext, ids: readonly string[]) => {
  assertScope(workspace, "schema:write");
  const known = await db
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(
      and(eq(crmObject.organizationId, workspace.organizationId), inArray(crmObject.id, [...ids])),
    );
  if (known.length !== ids.length) {
    throw badRequest("Some of those objects are not in this workspace.");
  }
  await db.transaction(async (tx) => {
    for (const [position, objectId] of ids.entries()) {
      await tx.update(crmObject).set({ position }).where(eq(crmObject.id, objectId));
    }
  });
  return { ok: true };
};
