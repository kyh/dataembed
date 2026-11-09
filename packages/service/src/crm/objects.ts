import type { ConfigActivityBody, ObjectFields } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type {
  ListedObject,
  ObjectWithSchema,
  ReorderObjectsInput,
  SetObjectKeyInput,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { and, asc, count, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { pluralize } from "@repo/contract/text";
import { nameKey } from "@repo/contract/workspace/display-name";

import { DataSourceError } from "../datasource/errors";
import type { KeyCheck, ObjectBinding } from "../datasource/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin } from "../workspace/workspace-context";
import { logConfigActivity } from "./activity-log";
import type { FieldChanges } from "./config-changes";
import { changedFields, undoneFields } from "./config-changes";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, listChanged, notFound } from "./errors";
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

/** So tables made or dropped in the database show up without anyone syncing. */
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

const OBJECT_FIELDS = [
  "description",
  "icon",
  "isHidden",
  "labelAttributeId",
  "labelPlural",
  "labelSingular",
  "position",
] as const;

const objectFieldsOf = (row: ObjectRow): Required<ObjectFields> => ({
  description: row.description,
  icon: row.icon,
  isHidden: row.isHidden,
  labelAttributeId: row.labelAttributeId,
  labelPlural: row.labelPlural,
  labelSingular: row.labelSingular,
  position: row.position,
});

const lockObject = async (executor: DbExecutor, organizationId: string, id: string) => {
  const [row] = await executor
    .select()
    .from(crmObject)
    .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, id)))
    .for("update");
  return row;
};

const logObjectChanges = (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  changed: readonly {
    changes: FieldChanges<ObjectFields>;
    row: Pick<ObjectRow, "id" | "labelPlural">;
  }[],
  revertsId?: string,
) =>
  logConfigActivity(
    executor,
    workspace,
    changed.map(({ changes, row }) => ({
      body: { ...changes, kind: "object_updated", name: row.labelPlural },
      objectId: row.id,
      recordId: null,
      revertsId,
    })),
  );

/** Hiding only changes what everyone's sidebar lists: a hidden table is read and written as before. */
export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  if (input.isHidden !== undefined) {
    assertAdmin(workspace, "hide or show a table");
  }
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, input.object);
  const labelAttribute =
    input.labelAttribute === undefined || input.labelAttribute === null
      ? input.labelAttribute
      : resolveAttribute(object.labelPlural, attributes, input.labelAttribute);
  const labelPlural =
    input.labelPlural === undefined
      ? object.labelPlural
      : storableLabel(input.labelPlural, "An object's name");
  const labelSingular =
    input.labelSingular === undefined
      ? object.labelSingular
      : storableLabel(input.labelSingular, "An object's singular name");

  const renamed = async (tx: DbTransaction) => {
    const locked = await lockObject(tx, workspace.organizationId, object.id);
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
      })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      )
      .returning();
    if (!locked || !row) {
      return null;
    }
    const changes = changedFields(objectFieldsOf(locked), objectFieldsOf(row), OBJECT_FIELDS);
    const activityIds =
      changes === null ? [] : await logObjectChanges(tx, workspace, [{ changes, row }]);
    return { activityIds, row };
  };
  let written: { activityIds: string[]; row: ObjectRow } | null;
  try {
    written = await db.transaction(renamed);
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.object) ? objectNameTaken(labelPlural) : error;
  }
  if (!written) {
    throw notFound("No such object in this workspace.");
  }
  return { activityIds: written.activityIds, object: toCrmObject(written.row, source) };
};

/**
 * A key is set once: a record's activity and the references to it name it by its key, so another
 * key would leave them naming other records.
 */
const refuseOtherKey = (
  object: Pick<ObjectRow, "labelPlural" | "primaryKey">,
  columns: readonly string[],
) => {
  if (object.primaryKey !== null && !sameColumns(object.primaryKey, columns)) {
    const key = object.primaryKey.map((column) => `"${column}"`).join(" + ");
    throw badRequest(
      `${object.labelPlural} already has a key, ${key}, and a key can't be changed.`,
    );
  }
};

export const setObjectKey = async (workspace: WorkspaceContext, input: SetObjectKeyInput) => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, input.object);
  refuseOtherKey(object, input.primaryKey);
  if (object.primaryKey !== null) {
    return { object: toCrmObject(object, source) };
  }
  const key = keyAttributes(attributes, input.primaryKey);
  await verifyKey(source, object, attributes, key);
  const columns = key.map((row) => row.columnName);
  const keyed = await db.transaction(async (tx) => {
    const locked = await lockObject(tx, workspace.organizationId, object.id);
    if (!locked) {
      return null;
    }
    refuseOtherKey(locked, columns);
    if (locked.primaryKey !== null) {
      return locked;
    }
    await tx
      .update(attribute)
      .set({
        isPrimaryKey: inArray(
          attribute.id,
          key.map((row) => row.id),
        ),
      })
      .where(
        and(
          eq(attribute.organizationId, workspace.organizationId),
          eq(attribute.objectId, object.id),
        ),
      );
    const [row] = await tx
      .update(crmObject)
      .set({ primaryKey: columns })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, object.id)),
      )
      .returning();
    return row ?? null;
  });
  if (!keyed) {
    throw notFound("No such object in this workspace.");
  }
  return { object: toCrmObject(keyed, source) };
};

export const undoObjectChange = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  change: Extract<ConfigActivityBody, { kind: "object_updated" }>,
) => {
  const row = await lockObject(tx, workspace.organizationId, objectId);
  if (!row) {
    throw notFound("That object is gone.");
  }
  const undone = undoneFields(objectFieldsOf(row), change, OBJECT_FIELDS);
  if (undone === null) {
    throw conflict("The object changed again since, so there is nothing left to undo.");
  }
  const { labelAttributeId, labelPlural } = undone.after;
  if (labelAttributeId !== undefined && labelAttributeId !== null) {
    const [named] = await tx
      .select({ id: attribute.id })
      .from(attribute)
      .where(
        and(
          eq(attribute.organizationId, workspace.organizationId),
          eq(attribute.objectId, objectId),
          eq(attribute.id, labelAttributeId),
        ),
      );
    if (!named) {
      throw conflict("The field that named its records was deleted since.");
    }
  }
  let updated: ObjectRow | undefined;
  try {
    [updated] = await tx
      .update(crmObject)
      .set({
        ...undone.after,
        ...(labelPlural !== undefined && { nameKey: nameKey(labelPlural) }),
      })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, objectId)),
      )
      .returning();
  } catch (error) {
    throw labelPlural !== undefined && violatesIndex(error, NAME_INDEXES.object)
      ? conflict(`Another object is called "${labelPlural}" now.`)
      : error;
  }
  return logObjectChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

// A duplicate is the list's own mistake; an unknown or missing object means the list changed since
// the caller read it (`listChanged`).
export const reorderObjects = async (workspace: WorkspaceContext, input: ReorderObjectsInput) => {
  const activityIds = await db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: crmObject.id,
        labelPlural: crmObject.labelPlural,
        position: crmObject.position,
        slug: crmObject.slug,
      })
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt))
      .for("update");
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
    await tx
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
    return await logObjectChanges(
      tx,
      workspace,
      ordered.flatMap((row, position) =>
        row.position === position
          ? []
          : [{ changes: { after: { position }, before: { position: row.position } }, row }],
      ),
    );
  });
  return { activityIds, ok: true };
};
