import { ORPCError } from "@orpc/server";
import type { ConfigActivityBody, ObjectSnapshot } from "@repo/contract/activity/activity-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type {
  KeyColumns,
  ObjectSummary,
  ReorderObjectsInput,
  SetObjectKeyInput,
  UpdateObjectInput,
} from "@repo/contract/object/object-schema";
import { toKeyColumns } from "@repo/contract/object/object-schema";
import { pluralize } from "@repo/contract/text";
import { and, asc, count, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor, DbTransaction } from "@repo/db/drizzle-client";
import { dataSources, fields as fieldTable, NAME_INDEXES, objects } from "@repo/db/drizzle-schema";

import { insertActivity } from "../activity/activity-log.ts";
import { sourceBridgesOf } from "../bridge/bridges.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { openSource } from "../data-source/source-handle.ts";
import { syncSoon } from "../data-source/table-sync.ts";
import { badRequest, conflict, notFound } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import type { ConfigChanges } from "../layer/config-changes.ts";
import { changedKeys, undoneKeys } from "../layer/config-changes.ts";
import { objectNameTaken, storableLabel, withNameIndex } from "../names.ts";
import { DataSourceError } from "../postgres/errors.ts";
import type { ObjectBinding } from "../postgres/source.ts";
import type { Move } from "../reorder.ts";
import { logOrder, planReorder, positionCase, undoneMoves } from "../reorder.ts";
import { listViewsByObject } from "../view/views.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { forCaller } from "./capabilities.ts";
import { objectNameColumns } from "./metadata-store.ts";
import { bindingOf, loadObjectSchema, noObjectNamed, resolveField } from "./metadata.ts";
import type { ObjectRow } from "./object-dto.ts";
import { toCallerObjectSchema, toCrmObject } from "./object-dto.ts";
import { designateKey, keyText } from "./object-key.ts";

const reachableNow = async <T extends { bridgeId: string | null }>(
  workspaceId: string,
  sources: readonly T[],
) => {
  if (sources.every((source) => source.bridgeId === null)) {
    return sources;
  }

  const bridges = await sourceBridgesOf(workspaceId);

  return sources.filter(
    ({ bridgeId }) => bridgeId === null || bridges.get(bridgeId)?.status.state === "online",
  );
};

/** Lists the objects, syncing as it lists each source due, but one whose bridge isn't online. */
export const listObjects = async (workspace: WorkspaceContext) => {
  const sources = await db
    .select({
      accessMode: dataSources.accessMode,
      bridgeId: dataSources.bridgeId,
      id: dataSources.id,
      introspectedAt: dataSources.introspectedAt,
      syncClaimedAt: dataSources.syncClaimedAt,
      syncFailedAt: dataSources.syncFailedAt,
      workspaceId: dataSources.workspaceId,
    })
    .from(dataSources)
    .where(eq(dataSources.workspaceId, workspace.workspaceId));

  const reachable = await reachableNow(workspace.workspaceId, sources);

  const underWay = await Promise.all(
    reachable.map(async (source) => await syncSoon(source, "listed")),
  );

  const syncing = underWay.some(Boolean);

  const [rows, fieldCounts] = await Promise.all([
    db
      .select()
      .from(objects)
      .where(eq(objects.workspaceId, workspace.workspaceId))
      .orderBy(asc(objects.position), asc(objects.createdAt)),
    db
      .select({ count: count(), objectId: fieldTable.objectId })
      .from(fieldTable)
      .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.hidden, false)))
      .groupBy(fieldTable.objectId),
  ]);

  const accessModes = new Map(sources.map((source) => [source.id, source]));
  const visibleFields = new Map(fieldCounts.map((row) => [row.objectId, row.count]));

  return {
    objects: rows.flatMap((row) => {
      const source = accessModes.get(row.dataSourceId);

      if (!source) {
        return [];
      }

      const listed: ObjectSummary = {
        ...forCaller(workspace, toCrmObject(row, source)),
        visibleFieldCount: visibleFields.get(row.id) ?? 0,
      };

      return [listed];
    }),
    syncing,
  };
};

export const getObject = async (workspace: WorkspaceContext, ref: string) => {
  const schema = await loadObjectSchema(db, workspace.workspaceId, ref);

  const views = await listViewsByObject(
    db,
    workspace,
    new Map([[schema.object.id, schema.fields]]),
  );

  return { ...toCallerObjectSchema(workspace, schema), views: views.get(schema.object.id) ?? [] };
};

const keyFields = (fields: readonly FieldRow[], keyColumns: KeyColumns) => {
  if (new Set(keyColumns).size !== keyColumns.length) {
    throw badRequest("Each key column can appear once.");
  }

  const columns = fields.filter(hasLiveColumn);

  return keyColumns.map((column) => {
    const row = columns.find((candidate) => candidate.sourceColumn === column);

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
  fields: readonly FieldRow[],
  key: readonly FieldRow[],
) => {
  const columns = key.map((row) => row.sourceColumn);
  const single = columns.length === 1;
  const subject = keyText(columns);

  const check = await scanKey(source, bindingOf(object, fields), columns, () => {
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

const OBJECT_SNAPSHOT_KEYS = [
  "description",
  "icon",
  "hidden",
  "labelFieldId",
  "labelPlural",
  "labelSingular",
  "position",
] as const;

const objectSnapshotOf = (row: ObjectRow) => ({
  description: row.description,
  icon: row.icon,
  hidden: row.hidden,
  labelFieldId: row.labelFieldId,
  labelPlural: row.labelPlural,
  labelSingular: row.labelSingular,
  position: row.position,
});

const lockObject = async (executor: DbExecutor, workspaceId: string, id: string) => {
  const [row] = await executor
    .select()
    .from(objects)
    .where(and(eq(objects.workspaceId, workspaceId), eq(objects.id, id)))
    .for("update");

  return row;
};

const logObjectChanges = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  changed: readonly {
    changes: ConfigChanges<ObjectSnapshot>;
    row: Pick<ObjectRow, "id" | "labelPlural">;
  }[],
  revertsActivityId?: string,
) =>
  await insertActivity(
    executor,
    workspace,
    changed.map(({ changes, row }) => ({
      body: { ...changes, kind: "object_updated", name: row.labelPlural },
      objectId: row.id,
      recordId: null,
      revertsActivityId,
    })),
  );

/** Hiding only changes what everyone's sidebar lists: a hidden table is read and written as before. */
export const updateObject = async (workspace: WorkspaceContext, input: UpdateObjectInput) => {
  const {
    fields,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.workspaceId, input.object);

  const labelFieldId =
    input.labelField === undefined || input.labelField === null
      ? input.labelField
      : resolveField(object.labelPlural, fields, input.labelField).id;

  const labelPlural =
    input.labelPlural === undefined
      ? undefined
      : storableLabel(input.labelPlural, "An object's name");

  const labelSingular =
    input.labelSingular === undefined
      ? undefined
      : storableLabel(input.labelSingular, "An object's singular name");

  const renamed = async (tx: DbTransaction) => {
    const locked = await lockObject(tx, workspace.workspaceId, object.id);

    const [row] = await tx
      .update(objects)
      .set({
        description: input.description,
        icon: input.icon,
        hidden: input.hidden,
        labelFieldId,
        labelSingular,
        updatedAt: sql`now()`,
        ...(labelPlural !== undefined && objectNameColumns(labelPlural)),
      })
      .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, object.id)))
      .returning();

    if (!locked || !row) {
      return null;
    }

    const changes = changedKeys(
      objectSnapshotOf(locked),
      objectSnapshotOf(row),
      OBJECT_SNAPSHOT_KEYS,
    );

    const activityIds =
      changes === null ? [] : await logObjectChanges(tx, workspace, [{ changes, row }]);

    return { activityIds, row };
  };

  const written = await withNameIndex(
    NAME_INDEXES.object,
    () => objectNameTaken(labelPlural ?? object.labelPlural),
    async () => await db.transaction(renamed),
  );

  if (!written) {
    throw notFound("No such object in this workspace.");
  }

  return { activityIds: written.activityIds, object: toCrmObject(written.row, source) };
};

export const setObjectKey = async (workspace: WorkspaceContext, input: SetObjectKeyInput) => {
  const {
    fields,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.workspaceId, input.object);

  const columns = toKeyColumns(input.keyColumns);

  if (columns === null) {
    throw badRequest("Name at least one key column.");
  }

  if (object.keyColumns === null) {
    await verifyKey(source, object, fields, keyFields(fields, columns));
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
  const row = await lockObject(tx, workspace.workspaceId, objectId);

  if (!row) {
    throw notFound("That object is gone.");
  }

  const undone = undoneKeys(objectSnapshotOf(row), change, OBJECT_SNAPSHOT_KEYS, "The object");
  const { labelFieldId, labelPlural } = undone.after;

  if (labelFieldId !== undefined && labelFieldId !== null) {
    const [named] = await tx
      .select({ id: fieldTable.id })
      .from(fieldTable)
      .where(
        and(
          eq(fieldTable.workspaceId, workspace.workspaceId),
          eq(fieldTable.objectId, objectId),
          eq(fieldTable.id, labelFieldId),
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
        .update(objects)
        .set({ ...undone.after, ...(labelPlural !== undefined && objectNameColumns(labelPlural)) })
        .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, objectId)))
        .returning(),
  );

  return await logObjectChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

const lockObjectOrder = (executor: DbExecutor, workspaceId: string) =>
  executor
    .select({
      id: objects.id,
      labelPlural: objects.labelPlural,
      position: objects.position,
      slug: objects.slug,
    })
    .from(objects)
    .where(eq(objects.workspaceId, workspaceId))
    .orderBy(asc(objects.position), asc(objects.createdAt))
    .for("update");

const writeObjectOrder = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  moves: readonly Move[],
  revertsActivityId?: string,
) => {
  if (moves.length === 0) {
    return [];
  }

  await executor
    .update(objects)
    .set({ position: positionCase(objects.id, moves) })
    .where(
      and(
        eq(objects.workspaceId, workspace.workspaceId),
        inArray(
          objects.id,
          moves.map((move) => move.id),
        ),
      ),
    );

  return await logOrder(executor, workspace, {
    list: "objects",
    moves: [...moves],
    objectId: null,
    revertsActivityId,
  });
};

export const reorderObjects = async (workspace: WorkspaceContext, input: ReorderObjectsInput) => {
  const activityIds = await db.transaction(async (tx) => {
    const rows = await lockObjectOrder(tx, workspace.workspaceId);

    const moves = planReorder(rows, input.objects, {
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

    return await writeObjectOrder(tx, workspace, moves);
  });

  return { activityIds, ok: true };
};

export const undoObjectOrder = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  { moves }: Extract<ConfigActivityBody, { kind: "order_updated" }>,
) =>
  await writeObjectOrder(
    tx,
    workspace,
    undoneMoves(await lockObjectOrder(tx, workspace.workspaceId), moves, "The objects' order"),
    entryId,
  );
