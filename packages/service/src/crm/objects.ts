/**
 * Object metadata: list, read (with attributes and views), update and reorder. An object is a
 * table of a data source: syncing the source makes it, and disconnecting the source removes it.
 * Listing them syncs, after the response, the sources whose tables were read long ago.
 */
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type {
  ListedObject,
  ObjectWithSchema,
  ReorderObjectsInput,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { and, asc, count, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { pluralize } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";

import { DataSourceError } from "../datasource/errors";
import type { KeyCheck, ObjectBinding } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin } from "../workspace/workspace-context";
import type { DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, listChanged, notFound } from "./errors";
import { NAME_INDEXES, objectNameTaken, storableLabel, violatesIndex } from "./names";
import {
  bindingOf,
  loadObjectSchema,
  loadSchemaOf,
  requireObjectRow,
  resolveAttribute,
  sameColumns,
} from "./metadata";
import { openSource } from "./sources";
import { STALE_SYNC_MS, syncInBackground } from "./table-sync";
import { loadViewRows, toViews } from "./views";

/**
 * Syncs, after the response, each source whose tables were last read over `STALE_SYNC_MS` ago (or
 * never): so tables made or dropped in the database show up without anyone syncing.
 */
const syncStaleSources = (
  sources: readonly Pick<DataSourceRow, "id" | "introspectedAt" | "organizationId">[],
) => {
  const readBefore = new Date(Date.now() - STALE_SYNC_MS);
  for (const source of sources) {
    if (source.introspectedAt === null || source.introspectedAt < readBefore) {
      syncInBackground(source, readBefore);
    }
  }
};

/**
 * Every object of the workspace, in its order (`reorderObjects`), with how many fields it shows;
 * hidden and missing ones too, flagged. Stale sources are synced after the response
 * (`syncStaleSources`).
 */
export const listObjects = async (workspace: WorkspaceContext) => {
  const [rows, sources, fieldCounts] = await Promise.all([
    db
      .select()
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt)),
    db
      .select({
        accessMode: dataSource.accessMode,
        id: dataSource.id,
        introspectedAt: dataSource.introspectedAt,
        organizationId: dataSource.organizationId,
      })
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
  syncStaleSources(sources);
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

/** An object (by id or slug) with its attributes and its views as the caller sees them, in order. */
export const getObject = async (
  workspace: WorkspaceContext,
  ref: string,
): Promise<ObjectWithSchema> => {
  const object = await requireObjectRow(db, workspace.organizationId, ref);
  // Its views' rows need only its id: they are read with its attributes and data source.
  const [{ attributes, dataSource: source }, viewRows] = await Promise.all([
    loadSchemaOf(db, object),
    loadViewRows(db, workspace.organizationId, [object.id]),
  ]);
  const projected = toCrmObject(object, source);
  return {
    attributes: attributes.map((row) => toAttribute(row, projected)),
    object: projected,
    views: await toViews(db, workspace, viewRows, attributes),
  };
};

/** Validates a designated key: live columns of the object, by column name. */
const keyAttributes = (attributes: readonly AttributeRow[], primaryKey: readonly string[]) => {
  if (new Set(primaryKey).size !== primaryKey.length) {
    throw badRequest("Each key column can appear once.");
  }
  const columns = attributes.filter(hasLiveColumn);
  return primaryKey.map((column) => {
    const row = columns.find((candidate) => candidate.columnName === column);
    if (!row) {
      throw badRequest(`"${column}" is not a column of this object.`);
    }
    return row;
  });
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
  key: readonly AttributeRow[],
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
 * The key an update designates, after its checks: it must be unique and non-null in the live
 * table. Null when the update leaves the key as it is.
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
  const key = keyAttributes(attributes, primaryKey);
  await verifyKey(schema.dataSource, object, attributes, key);
  return key;
};

/**
 * Clears the object's record activity: logged under the record ids of the key it had, it would
 * attach to other records under a new one.
 */
const clearRecordActivity = (tx: DbTransaction, object: ObjectRow) =>
  tx
    .delete(activity)
    .where(
      and(eq(activity.organizationId, object.organizationId), eq(activity.objectId, object.id)),
    );

/**
 * Changes an object's labels, icon, description, record-name attribute, key (`designatedKey`) or
 * whether it's hidden. Hiding is for owners and admins: it changes what everyone's sidebar lists
 * (and only that: a hidden table is read and written as before).
 */
export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  if (input.isHidden !== undefined) {
    assertAdmin(workspace, "hide or show a table");
  }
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
      await clearRecordActivity(tx, object);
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
        isHidden: input.isHidden ?? object.isHidden,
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
