import type { ConfigActivityBody, FieldSnapshot } from "@repo/contract/activity/activity-schema";
import { findRef } from "@repo/contract/field/field-ref";
import type { FieldConfig } from "@repo/contract/field/field-schema";
import { fieldDeleteProblem } from "@repo/contract/field/field-schema";
import type {
  FieldRefInput,
  ReorderFieldsInput,
  UpdateFieldInput,
} from "@repo/contract/object/object-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import { and, asc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields as fieldTable, NAME_INDEXES, objects } from "@repo/db/drizzle-schema";

import { insertActivity } from "../activity/activity-log.ts";
import { badRequest, conflict, notFound } from "../errors.ts";
import type { ConfigChanges } from "../layer/config-changes.ts";
import { changedKeys, undoneKeys } from "../layer/config-changes.ts";
import { mergeConfigPatch } from "../layer/config-patch.ts";
import { fieldLabelTaken, storableLabel, withNameIndex } from "../names.ts";
import { fieldLabelColumns } from "../object/metadata-store.ts";
import {
  loadObjectSchema,
  noSuchField,
  requireObjectRow,
  resolveField,
} from "../object/metadata.ts";
import { toCrmObject } from "../object/object-dto.ts";
import { bindColumn } from "../postgres/type-map.ts";
import { definitionOf } from "../record/records.ts";
import type { Move } from "../reorder.ts";
import { logOrder, planReorder, positionCase, undoneMoves } from "../reorder.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { FieldRow } from "./field-dto.ts";
import { toField } from "./field-dto.ts";
import { parseFieldConfig } from "./field-types.ts";

const requireFieldOf = async (workspaceId: string, input: FieldRefInput) => {
  const { fields, dataSource, object } = await loadObjectSchema(db, workspaceId, input.object);

  return {
    dataSource,
    object,
    row: resolveField(object.labelPlural, fields, input.field),
  };
};

const optionValues = (config: FieldConfig) =>
  (config.options ?? [])
    .map((option) => option.value)
    .toSorted()
    .join("\u0000");

const optionsFromDatabase = (row: FieldRow) =>
  row.type === "select" ||
  bindColumn({
    isArray: row.isArray,
    name: row.sourceColumn,
    sourceType: row.sourceType,
  }).kind === "enum";

const nextConfig = (row: FieldRow, patch: UpdateFieldInput["config"] = {}) => {
  const definition = definitionOf(row);

  if (!optionsFromDatabase(row)) {
    return parseFieldConfig(definition, mergeConfigPatch(row.config, patch));
  }

  const options = patch.options ?? row.config.options ?? [];

  if (optionValues({ options }) !== optionValues(row.config)) {
    throw badRequest(
      "This column's options come from the database: rename or recolor them, but keep the same values.",
    );
  }

  const parsed = parseFieldConfig(
    definition,
    mergeConfigPatch({ ...row.config, options: undefined }, { ...patch, options: undefined }),
  );

  return { ...parsed, options };
};

const FIELD_SNAPSHOT_KEYS = ["config", "description", "hidden", "label", "position"] as const;

const fieldSnapshotOf = (row: FieldRow) => ({
  config: row.config,
  description: row.description,
  hidden: row.hidden,
  label: row.label,
  position: row.position,
});

const lockField = async (executor: DbExecutor, workspaceId: string, id: string) => {
  const [row] = await executor
    .select()
    .from(fieldTable)
    .where(and(eq(fieldTable.workspaceId, workspaceId), eq(fieldTable.id, id)))
    .for("update");

  return row;
};

const logFieldChanges = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  changed: readonly { changes: ConfigChanges<FieldSnapshot>; row: FieldRow }[],
  revertsActivityId?: string,
) =>
  await insertActivity(
    executor,
    workspace,
    changed.map(({ changes, row }) => ({
      body: { ...changes, fieldId: row.id, kind: "field_updated", name: row.label },
      objectId: row.objectId,
      recordId: null,
      revertsActivityId,
    })),
  );

export const updateField = async (workspace: WorkspaceContext, input: UpdateFieldInput) => {
  const { dataSource, object, row } = await requireFieldOf(workspace.workspaceId, input);

  const label =
    input.label === undefined ? undefined : storableLabel(input.label, "A field's name");

  const written = await withNameIndex(
    NAME_INDEXES.field,
    () => fieldLabelTaken(object.labelPlural, label ?? row.label),
    async () =>
      await db.transaction(async (tx) => {
        const locked = await lockField(tx, workspace.workspaceId, row.id);

        const [updated] = await tx
          .update(fieldTable)
          .set({
            config: locked && input.config && nextConfig(locked, input.config),
            description: input.description,
            hidden: input.hidden,
            updatedAt: sql`now()`,
            ...(label !== undefined && fieldLabelColumns(label)),
          })
          .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.id, row.id)))
          .returning();

        if (!locked || !updated) {
          return null;
        }

        const changes = changedKeys(
          fieldSnapshotOf(locked),
          fieldSnapshotOf(updated),
          FIELD_SNAPSHOT_KEYS,
        );

        const activityIds =
          changes === null ? [] : await logFieldChanges(tx, workspace, [{ changes, row: updated }]);

        return { activityIds, updated };
      }),
  );

  if (!written) {
    throw notFound("No such field in this workspace.");
  }

  return {
    activityIds: written.activityIds,
    field: toField(written.updated, toCrmObject(object, dataSource)),
  };
};

export const undoFieldChange = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  change: Extract<ConfigActivityBody, { kind: "field_updated" }>,
) => {
  const row = await lockField(tx, workspace.workspaceId, change.fieldId);

  if (!row) {
    throw notFound("That field was deleted since.");
  }

  const undone = undoneKeys(fieldSnapshotOf(row), change, FIELD_SNAPSHOT_KEYS, "The field");
  const { label } = undone.after;

  const [updated] = await withNameIndex(
    NAME_INDEXES.field,
    () => conflict(`Another field is called "${label ?? row.label}" now.`),
    () =>
      tx
        .update(fieldTable)
        .set({ ...undone.after, ...(label !== undefined && fieldLabelColumns(label)) })
        .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.id, row.id)))
        .returning(),
  );

  return await logFieldChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

export const deleteField = async (workspace: WorkspaceContext, input: FieldRefInput) => {
  const { object, row } = await requireFieldOf(workspace.workspaceId, input);
  await db.transaction(async (tx) => {
    const [lockedObject] = await tx
      .select({ keyColumns: objects.keyColumns })
      .from(objects)
      .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, object.id)))
      .for("no key update");

    const locked = await lockField(tx, workspace.workspaceId, row.id);

    if (!lockedObject || !locked) {
      throw notFound("No such field in this workspace.");
    }

    const problem = fieldDeleteProblem({
      missing: locked.missing,
      isPrimaryKey: isKeyColumn(lockedObject, locked.sourceColumn),
      label: locked.label,
    });

    if (problem !== null) {
      throw badRequest(problem);
    }

    await tx
      .delete(fieldTable)
      .where(and(eq(fieldTable.workspaceId, workspace.workspaceId), eq(fieldTable.id, locked.id)));
  });

  return { deleted: true };
};

const lockObjectFields = (executor: DbExecutor, workspaceId: string, objectId: string) =>
  executor
    .select()
    .from(fieldTable)
    .where(and(eq(fieldTable.workspaceId, workspaceId), eq(fieldTable.objectId, objectId)))
    .orderBy(asc(fieldTable.position), asc(fieldTable.createdAt))
    .for("update");

const writeFieldOrder = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  objectId: string,
  moves: readonly Move[],
  revertsActivityId?: string,
) => {
  if (moves.length === 0) {
    return [];
  }

  await executor
    .update(fieldTable)
    .set({ position: positionCase(fieldTable.id, moves) })
    .where(
      and(
        eq(fieldTable.workspaceId, workspace.workspaceId),
        inArray(
          fieldTable.id,
          moves.map((move) => move.id),
        ),
      ),
    );

  return await logOrder(executor, workspace, {
    list: "fields",
    moves: [...moves],
    objectId,
    revertsActivityId,
  });
};

export const reorderFields = async (workspace: WorkspaceContext, input: ReorderFieldsInput) => {
  const object = await requireObjectRow(db, workspace.workspaceId, input.object);

  const activityIds = await db.transaction(async (tx) => {
    const locked = await lockObjectFields(tx, workspace.workspaceId, object.id);

    const moves = planReorder(locked, input.fields, {
      find: (ref) => findRef(locked, ref),
      label: (row) => row.label,
      noun: `field of ${object.labelPlural}`,
      unknown: (ref) => noSuchField(object.labelPlural, locked, ref),
    });

    return await writeFieldOrder(tx, workspace, object.id, moves);
  });

  return { activityIds, ok: true };
};

export const undoFieldOrder = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  objectId: string,
  { moves }: Extract<ConfigActivityBody, { kind: "order_updated" }>,
) => {
  const locked = await lockObjectFields(tx, workspace.workspaceId, objectId);

  return await writeFieldOrder(
    tx,
    workspace,
    objectId,
    undoneMoves(locked, moves, "The fields' order"),
    entryId,
  );
};
