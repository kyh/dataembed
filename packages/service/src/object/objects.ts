import type { ConfigActivityBody, ObjectFields } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type {
  KeyColumns,
  ListedObject,
  ReorderObjectsInput,
  SetObjectKeyInput,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { and, asc, count, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { pluralize } from "@repo/contract/text";

import { DataSourceError } from "../postgres/errors";
import type { ObjectBinding } from "../postgres/source";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { insertActivity } from "../activity/activity-log";
import type { FieldChanges } from "../crm/config-changes";
import { changedFields, undoneFields } from "../crm/config-changes";
import type { DbExecutor, DbTransaction } from "../crm/db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "../crm/dto";
import { toCallerObjectSchema, toCrmObject } from "../crm/dto";
import { forCaller } from "../crm/capabilities";
import { badRequest, conflict, notFound } from "../crm/errors";
import { objectNameColumns } from "../crm/metadata-store";
import { NAME_INDEXES, objectNameTaken, storableLabel, withNameIndex } from "../crm/names";
import {
  bindingOf,
  loadAttributeRowsByObject,
  loadObjectSchema,
  noObjectNamed,
  requireDataSourceRef,
  resolveAttribute,
} from "../crm/metadata";
import { designateKey, keyText } from "./object-key";
import { planReorder, positionCase } from "../crm/reorder";
import { openSource } from "../data-source/sources";
import { sourceBridgesOf } from "../bridge/bridges";
import { syncSoon } from "../data-source/table-sync";
import { listViewsByObject } from "../view/views";

const reachableNow = async <T extends { bridgeId: string | null }>(
  organizationId: string,
  sources: readonly T[],
) => {
  if (sources.every((source) => source.bridgeId === null)) {
    return sources;
  }

  const bridges = await sourceBridgesOf(organizationId);

  return sources.filter(
    ({ bridgeId }) => bridgeId === null || bridges.get(bridgeId)?.status.state === "online",
  );
};

/** Lists the objects, syncing as it lists each source due, but one whose bridge isn't online. */
export const listObjects = async (workspace: WorkspaceContext) => {
  const sources = await db
    .select({
      accessMode: dataSource.accessMode,
      bridgeId: dataSource.bridgeId,
      id: dataSource.id,
      introspectedAt: dataSource.introspectedAt,
      organizationId: dataSource.organizationId,
      syncClaimedAt: dataSource.syncClaimedAt,
      syncFailedAt: dataSource.syncFailedAt,
    })
    .from(dataSource)
    .where(eq(dataSource.organizationId, workspace.organizationId));

  const reachable = await reachableNow(workspace.organizationId, sources);
  const underWay = await Promise.all(reachable.map((source) => syncSoon(source, "listed")));
  const syncing = underWay.some(Boolean);

  const [rows, fieldCounts] = await Promise.all([
    db
      .select()
      .from(crmObject)
      .where(eq(crmObject.organizationId, workspace.organizationId))
      .orderBy(asc(crmObject.position), asc(crmObject.createdAt)),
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
        ...forCaller(workspace, toCrmObject(row, source)),
        visibleFieldCount: visibleFields.get(row.id) ?? 0,
      };

      return [listed];
    }),
    syncing,
  };
};

const defaultSchemaOf = (source: DataSourceRow) =>
  source.sampleBuiltAt === null ? "public" : (source.schemas[0] ?? "public");

/** Hidden tables and columns too, since SQL reads them; not one that's gone. */
export const listSourceTables = async (workspace: WorkspaceContext, ref: string) => {
  const source = await requireDataSourceRef(db, workspace.organizationId, ref);

  const rows = await db
    .select({ id: crmObject.id, name: crmObject.sourceTable, schema: crmObject.sourceSchema })
    .from(crmObject)
    .where(
      and(
        eq(crmObject.organizationId, workspace.organizationId),
        eq(crmObject.dataSourceId, source.id),
        eq(crmObject.drift, "ok"),
      ),
    )
    .orderBy(asc(crmObject.sourceSchema), asc(crmObject.sourceTable));

  const columns = await loadAttributeRowsByObject(
    db,
    workspace.organizationId,
    rows.map((row) => row.id),
  );

  return {
    defaultSchema: defaultSchemaOf(source),
    tables: rows.map(({ id, name, schema }) => ({
      columns: (columns.get(id) ?? []).filter(hasLiveColumn).map((column) => column.columnName),
      name,
      schema,
    })),
  };
};

export const getObject = async (workspace: WorkspaceContext, ref: string) => {
  const schema = await loadObjectSchema(db, workspace.organizationId, ref);

  const views = await listViewsByObject(
    db,
    workspace,
    new Map([[schema.object.id, schema.attributes]]),
  );

  return { ...toCallerObjectSchema(workspace, schema), views: views.get(schema.object.id) ?? [] };
};

const keyAttributes = (attributes: readonly AttributeRow[], primaryKey: KeyColumns) => {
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
) => {
  try {
    const handle = await openSource(source);

    return await handle.reader.checkKey(binding, columns);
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
  const single = columns.length === 1;
  const subject = keyText(columns);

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

const objectFieldsOf = (row: ObjectRow) => ({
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
  insertActivity(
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
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, input.object);

  const labelAttributeId =
    input.labelAttribute === undefined || input.labelAttribute === null
      ? input.labelAttribute
      : resolveAttribute(object.labelPlural, attributes, input.labelAttribute).id;

  const labelPlural =
    input.labelPlural === undefined
      ? undefined
      : storableLabel(input.labelPlural, "An object's name");

  const labelSingular =
    input.labelSingular === undefined
      ? undefined
      : storableLabel(input.labelSingular, "An object's singular name");

  const renamed = async (tx: DbTransaction) => {
    const locked = await lockObject(tx, workspace.organizationId, object.id);

    const [row] = await tx
      .update(crmObject)
      .set({
        description: input.description,
        icon: input.icon,
        isHidden: input.isHidden,
        labelAttributeId,
        labelSingular,
        updatedAt: sql`now()`,
        ...(labelPlural !== undefined && objectNameColumns(labelPlural)),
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

  const written = await withNameIndex(
    NAME_INDEXES.object,
    () => objectNameTaken(labelPlural ?? object.labelPlural),
    () => db.transaction(renamed),
  );

  if (!written) {
    throw notFound("No such object in this workspace.");
  }

  return { activityIds: written.activityIds, object: toCrmObject(written.row, source) };
};

export const setObjectKey = async (workspace: WorkspaceContext, input: SetObjectKeyInput) => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, input.object);

  const columns = toKeyColumns(input.primaryKey);

  if (columns === null) {
    throw badRequest("Name at least one key column.");
  }

  if (object.primaryKey === null) {
    await verifyKey(source, object, attributes, keyAttributes(attributes, columns));
  }

  return { object: toCrmObject(await designateKey(db, object, columns), source) };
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

  const undone = undoneFields(objectFieldsOf(row), change, OBJECT_FIELDS, "The object");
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

  const [updated] = await withNameIndex(
    NAME_INDEXES.object,
    () => conflict(`Another object is called "${labelPlural ?? row.labelPlural}" now.`),
    () =>
      tx
        .update(crmObject)
        .set({ ...undone.after, ...(labelPlural !== undefined && objectNameColumns(labelPlural)) })
        .where(
          and(eq(crmObject.organizationId, workspace.organizationId), eq(crmObject.id, objectId)),
        )
        .returning(),
  );

  return logObjectChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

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

    const { ids, moved, ordered } = planReorder(rows, input.objects, {
      find: (ref) => {
        const name = ref.trim();

        return rows.find((row) => row.id === name || row.slug === name.toLowerCase()) ?? null;
      },
      label: (row) => row.labelPlural,
      noun: "object of the workspace",
      unknown: (ref) =>
        noObjectNamed(
          ref.trim(),
          rows.map((row) => row.slug),
        ),
    });

    await tx
      .update(crmObject)
      .set({ position: positionCase(crmObject.id, ordered) })
      .where(
        and(eq(crmObject.organizationId, workspace.organizationId), inArray(crmObject.id, ids)),
      );

    return await logObjectChanges(
      tx,
      workspace,
      moved.map(({ position, row }) => ({
        changes: { after: { position }, before: { position: row.position } },
        row,
      })),
    );
  });

  return { activityIds, ok: true };
};
