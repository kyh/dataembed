/**
 * Object metadata: list, read (with attributes and views), create on the managed source, update
 * and delete. Creating runs DDL (a new table); deleting a managed object drops its table, while
 * deleting an imported one only stops exposing it.
 */
import { isColumnAttribute } from "@repo/contract/crm/attribute-schema";
import type {
  CreateObjectInput,
  ListedObject,
  ObjectWithSchema,
  ReorderObjectsInput,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { and, asc, count, eq, exists, inArray, ne, sql } from "@repo/db";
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
import { pluralize } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";

import { DataSourceError } from "../datasource/errors";
import type { KeyCheck, ObjectBinding, SourceTypeMap } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin } from "../workspace/workspace-context";
import { listChanged } from "./attributes";
import { findManagedSource } from "./bootstrap";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, nameTaken, notFound } from "./errors";
import { createManagedObject, dropManagedObject, ManagedNameTakenError } from "./managed-objects";
import { objectNamesOf } from "./metadata-store";
import { NAME_INDEXES, objectNameTaken, storableLabel, violatesIndex } from "./names";
import type { ColumnAttributeRow } from "./metadata";
import {
  bindingOf,
  loadObjectSchema,
  loadSchemaOf,
  requireDataSourceRef,
  requireObjectRow,
  resolveAttribute,
  sameColumns,
} from "./metadata";
import type { SlugAttempt } from "./slugs";
import { createWithSlug } from "./slugs";
import { openSource, typeMapOf } from "./sources";
import { listViews, loadViewRows, toViews } from "./views";

/** Every object of the workspace, in its order (`reorderObjects`), with how many fields it shows. */
export const listObjects = async (workspace: WorkspaceContext) => {
  const [rows, sources, fieldCounts] = await Promise.all([
    db
      .select()
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt)),
    db
      .select({ accessMode: dataSource.accessMode, id: dataSource.id })
      .from(dataSource)
      .where(eq(dataSource.organizationId, workspace.organizationId)),
    db
      .select({ count: count(), objectId: attribute.objectId })
      .from(attribute)
      .where(
        and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.isHidden, false)),
      )
      .groupBy(attribute.objectId),
  ]);
  const accessModes = new Map(sources.map((source) => [source.id, source]));
  const visibleFields = new Map(fieldCounts.map((row) => [row.objectId, row.count]));
  return {
    objects: rows.flatMap((row) => {
      const source = accessModes.get(row.dataSourceId);
      if (!source) {
        return [];
      }
      const listed: ListedObject = {
        ...toCrmObject(row, source),
        visibleFieldCount: visibleFields.get(row.id) ?? 0,
      };
      return [listed];
    }),
  };
};

/** An object (by id or slug) with its attributes and the views the caller sees, in order. */
export const getObject = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<ObjectWithSchema> => {
  const object = await requireObjectRow(db, workspace.organizationId, ref);
  // Its views' rows need only its id: they are read with its attributes and data source.
  const [{ attributes, dataSource: source }, viewRows] = await Promise.all([
    loadSchemaOf(db, object),
    loadViewRows(db, workspace, [object.id]),
  ]);
  const projected = toCrmObject(object, source);
  return {
    attributes: attributes.map((row) => toAttribute(row, projected)),
    object: projected,
    views: await toViews(workspace.organizationId, viewRows, attributes),
  };
};

/** Creates a custom object on the managed source: a table with id, timestamps and a Name. */
export const createObject = async (
  workspace: WorkspaceContext,
  input: CreateObjectInput,
): Promise<ObjectWithSchema> => {
  const source = await findManagedSource(db, workspace.organizationId);
  if (!source) {
    throw notFound("This workspace has no managed data source.");
  }
  const labelPlural = storableLabel(input.labelPlural, "An object's name");
  const labelSingular = storableLabel(input.labelSingular, "An object's singular name");
  // Checked before any DDL; the unique index decides a race with another create.
  const { nameKeys } = await objectNamesOf(db, workspace.organizationId);
  if (nameKeys.has(nameKey(labelPlural))) {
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
    throw nameTaken(`Another object already uses the slug "${outcome.taken ?? input.slug ?? ""}".`);
  }
  const projected = toCrmObject(created.object, source);
  return {
    attributes: created.attributes.map((row) => toAttribute(row, projected)),
    object: projected,
    views: await listViews(db, workspace, created.object.id, created.attributes),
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

/**
 * What is stored under the object's record ids, in one round trip: overlay values or timeline
 * events (`data`), and writes still waiting to be booked (`pending`, `record_write_intent`).
 */
const storedUnderKey = async (executor: DbExecutor, object: ObjectRow) => {
  const { id: objectId, organizationId } = object;
  const values = executor
    .select({ recordId: recordValue.recordId })
    .from(recordValue)
    .where(and(eq(recordValue.organizationId, organizationId), eq(recordValue.objectId, objectId)));
  const events = executor
    .select({ recordId: recordEvent.recordId })
    .from(recordEvent)
    .where(and(eq(recordEvent.organizationId, organizationId), eq(recordEvent.objectId, objectId)));
  const intents = executor
    .select({ writeId: recordWriteIntent.writeId })
    .from(recordWriteIntent)
    .where(
      and(
        eq(recordWriteIntent.organizationId, organizationId),
        eq(recordWriteIntent.objectId, objectId),
      ),
    );
  const [stored] = await executor.execute<{ data: boolean; pending: boolean }>(
    sql`SELECT ${exists(values)} OR ${exists(events)} AS data, ${exists(intents)} AS pending`,
  );
  return { data: stored?.data === true, pending: stored?.pending === true };
};

/**
 * Refuses to change the key of an object that has a key and record data under it (overlay
 * values, events, or writes still being recorded), which would attach to other records.
 */
const assertKeyChangeable = async (executor: DbExecutor, object: ObjectRow) => {
  if (object.primaryKey === null) {
    return;
  }
  const stored = await storedUnderKey(executor, object);
  if (stored.data) {
    throw conflict(
      "Field values and activity are stored under the current key; changing it would attach them to other records.",
    );
  }
  if (stored.pending) {
    throw conflict("Writes of this object are still being recorded; try again in a minute.");
  }
};

/** The source's key check, with a timeout reported as `timeoutMessage()`. */
const scanKey = async (
  source: DataSourceRow,
  binding: ObjectBinding,
  columns: string[],
  timeoutMessage: () => string,
): Promise<KeyCheck> => {
  try {
    return await openSource(source).reader.checkKey(binding, columns);
  } catch (error) {
    if (error instanceof DataSourceError && error.code === "timeout") {
      throw new ORPCError("GATEWAY_TIMEOUT", { cause: error, message: timeoutMessage() });
    }
    throw error;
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
  const check = await scanKey(source, bindingOf(source, object, attributes), columns, () => {
    const verb = single ? "is" : "are";
    return `Checking that ${subject} ${verb} unique took too long: the table may be too large to scan. Try again, or choose columns with a unique index.`;
  });
  if (check.duplicates > 0) {
    throw badRequest(
      `${subject} ${single ? "has" : "have"} ${pluralize(check.duplicates, "duplicate value")} — choose columns that are unique together.`,
    );
  }
  if (check.nulls > 0) {
    throw badRequest(
      `${subject} ${single ? "has" : "have"} ${pluralize(check.nulls, "empty value")} — a key needs a value in every row.`,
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
  if (!primaryKey || sameColumns(object.primaryKey, primaryKey)) {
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

/** Locks an object's row (`FOR UPDATE`) for the rest of `tx`. */
const lockObjectRow = (tx: DbTransaction, organizationId: string, objectId: string) =>
  tx
    .select({ id: crmObject.id })
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, objectId)))
    .for("update");

/**
 * Locks the object's row against record writes for the rest of `tx` and checks again that its
 * key may change: every intent's INSERT and every booking locks the row (`FOR KEY SHARE`) and
 * checks the key its write proved its records under, so each one either landed before this check
 * (and is seen by it) or waits for this transaction and then finds the key changed (its write
 * fails, nothing saved). Writes made while the key scan ran are caught here.
 */
const lockForKeyChange = async (tx: DbTransaction, object: ObjectRow) => {
  await lockObjectRow(tx, object.organizationId, object.id);
  await assertKeyChangeable(tx, object);
};

export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  const schema = await loadObjectSchema(db, workspace.organizationId, input.object);
  const { attributes, dataSource: source, object } = schema;
  const labelAttribute =
    input.labelAttribute === undefined || input.labelAttribute === null
      ? input.labelAttribute
      : resolveAttribute(object.labelPlural, attributes, input.labelAttribute);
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
          labelAttribute === undefined ? object.labelAttributeId : (labelAttribute?.id ?? null),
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

/**
 * The type a connected column falls back to once its reference target is gone, as its source's
 * type map reads the column.
 */
const plainTypeOf = (typeMap: SourceTypeMap, row: AttributeRow) => {
  if (!row.sourceType || !row.columnName) {
    return "text";
  }
  const column = { isArray: row.isArray, name: row.columnName, sourceType: row.sourceType };
  return typeMap.attributeType({ ...column, kind: typeMap.bindColumn(column).kind });
};

/**
 * Deletes an object. A managed object's table is dropped, and so are managed reference columns
 * pointing at it — all in one DDL transaction, before any metadata changes, so a failure leaves
 * everything as it was. References on connected tables fall back to their plain type (the column
 * is the customer's). Views, overlay values and the timeline go with the object.
 */
export const deleteObject = async (workspace: WorkspaceContext, ref: string) => {
  const object = await requireObjectRow(db, workspace.organizationId, ref);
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
  // References link tables of one source: the deleted object's.
  const typeMap = typeMapOf(
    await requireDataSourceRef(db, workspace.organizationId, object.dataSourceId),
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
    await lockObjectRow(tx, workspace.organizationId, object.id);
    const dropped = new Set(managedReferences.map((row) => row.id));
    if (dropped.size > 0) {
      await tx.delete(attribute).where(inArray(attribute.id, [...dropped]));
    }
    for (const row of references.filter((candidate) => !dropped.has(candidate.id))) {
      await tx
        .update(attribute)
        .set({ config: {}, type: plainTypeOf(typeMap, row) })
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

/**
 * Sets the workspace's object order (the sidebar, the home page and lists follow it): the `i`-th
 * object named gets position `i`. Every object must be named, each once, by id or slug. A list
 * that names an object twice is BAD_REQUEST (the list's own mistake); one that names an object the
 * workspace doesn't have, or not as many as it has (one came or went since the caller read them),
 * is BAD_REQUEST `listChanged`.
 */
export const reorderObjects = async (workspace: WorkspaceContext, input: ReorderObjectsInput) => {
  const rows = await db
    .select({ id: crmObject.id, labelPlural: crmObject.labelPlural, slug: crmObject.slug })
    .from(crmObject)
    .where(eq(crmObject.organizationId, workspace.organizationId))
    .orderBy(asc(crmObject.position), asc(crmObject.createdAt));
  const seen = new Set<string>();
  const ordered = input.objects.map((ref) => {
    const name = ref.trim();
    const row = rows.find(
      (candidate) => candidate.id === name || candidate.slug === name.toLowerCase(),
    );
    if (!row) {
      throw listChanged(
        `No object "${name}" in this workspace. Its objects' slugs: ${rows.map((candidate) => candidate.slug).join(", ")}.`,
      );
    }
    if (seen.has(row.id)) {
      throw badRequest(`${row.labelPlural} is given more than once.`);
    }
    seen.add(row.id);
    return row;
  });
  if (ordered.length !== rows.length) {
    throw listChanged(
      `Name every object of the workspace in its new order: ${pluralize(rows.length, "object")}, not ${ordered.length}.`,
    );
  }
  const positions = ordered.map((row, position) => sql`WHEN ${row.id}::uuid THEN ${position}`);
  await db
    .update(crmObject)
    .set({ position: sql`(CASE ${crmObject.id} ${sql.join(positions, sql` `)} END)::integer` })
    .where(
      and(
        eq(crmObject.organizationId, workspace.organizationId),
        inArray(
          crmObject.id,
          ordered.map((row) => row.id),
        ),
      ),
    );
  return { ok: true };
};
