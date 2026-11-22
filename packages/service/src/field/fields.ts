import type {
  AttributeSnapshot,
  ConfigActivityBody,
} from "@repo/contract/activity/activity-schema";
import { findRef } from "@repo/contract/field/field-ref";
import type { AttributeConfig } from "@repo/contract/field/field-schema";
import { attributeDeleteProblem } from "@repo/contract/field/field-schema";
import type {
  AttributeRefInput,
  ReorderAttributesInput,
  UpdateAttributeInput,
} from "@repo/contract/object/object-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import { and, asc, eq, inArray, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, NAME_INDEXES, objects } from "@repo/db/drizzle-schema";
import type { DbExecutor } from "@repo/db/drizzle-client";

import { bindColumn } from "../postgres/type-map";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { insertActivity } from "../activity/activity-log";
import type { ConfigChanges } from "../layer/config-changes";
import { changedKeys, undoneKeys } from "../layer/config-changes";
import { mergeConfigPatch } from "../layer/config-patch";
import type { AttributeRow } from "./field-dto";
import { toAttribute } from "./field-dto";
import { toCrmObject } from "../object/object-dto";
import { badRequest, conflict, notFound } from "../errors";
import { parseAttributeConfig } from "./field-types";
import {
  loadObjectSchema,
  noSuchAttribute,
  requireObjectRow,
  resolveAttribute,
} from "../object/metadata";
import { attributeLabelColumns } from "../object/metadata-store";
import { fieldLabelTaken, storableLabel, withNameIndex } from "../names";
import { definitionOf } from "../record/records";
import { planReorder, positionCase } from "../reorder";

const requireAttributeOf = async (workspaceId: string, input: AttributeRefInput) => {
  const { attributes, dataSource, object } = await loadObjectSchema(db, workspaceId, input.object);

  return {
    dataSource,
    object,
    row: resolveAttribute(object.labelPlural, attributes, input.attribute),
  };
};

const optionValues = (config: AttributeConfig) =>
  (config.options ?? [])
    .map((option) => option.value)
    .toSorted()
    .join("\u0000");

const optionsFromDatabase = (row: AttributeRow) =>
  row.type === "select" ||
  bindColumn({
    isArray: row.isArray,
    name: row.columnName,
    sourceType: row.sourceType,
  }).kind === "enum";

const nextConfig = (row: AttributeRow, patch: UpdateAttributeInput["config"] = {}) => {
  const definition = definitionOf(row);

  if (!optionsFromDatabase(row)) {
    return parseAttributeConfig(definition, mergeConfigPatch(row.config, patch));
  }

  const options = patch.options ?? row.config.options ?? [];

  if (optionValues({ options }) !== optionValues(row.config)) {
    throw badRequest(
      "This column's options come from the database: rename or recolor them, but keep the same values.",
    );
  }

  const parsed = parseAttributeConfig(
    definition,
    mergeConfigPatch({ ...row.config, options: undefined }, { ...patch, options: undefined }),
  );

  return { ...parsed, options };
};

const ATTRIBUTE_SNAPSHOT_KEYS = ["config", "description", "hidden", "label", "position"] as const;

const attributeSnapshotOf = (row: AttributeRow) => ({
  config: row.config,
  description: row.description,
  hidden: row.hidden,
  label: row.label,
  position: row.position,
});

const lockAttribute = async (executor: DbExecutor, workspaceId: string, id: string) => {
  const [row] = await executor
    .select()
    .from(attribute)
    .where(and(eq(attribute.workspaceId, workspaceId), eq(attribute.id, id)))
    .for("update");

  return row;
};

const logAttributeChanges = (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  changed: readonly { changes: ConfigChanges<AttributeSnapshot>; row: AttributeRow }[],
  revertsActivityId?: string,
) =>
  insertActivity(
    executor,
    workspace,
    changed.map(({ changes, row }) => ({
      body: { ...changes, attributeId: row.id, kind: "attribute_updated", name: row.label },
      objectId: row.objectId,
      recordId: null,
      revertsActivityId,
    })),
  );

export const updateAttribute = async (workspace: WorkspaceContext, input: UpdateAttributeInput) => {
  const { dataSource, object, row } = await requireAttributeOf(workspace.workspaceId, input);

  const label =
    input.label === undefined ? undefined : storableLabel(input.label, "A field's name");

  const written = await withNameIndex(
    NAME_INDEXES.field,
    () => fieldLabelTaken(object.labelPlural, label ?? row.label),
    () =>
      db.transaction(async (tx) => {
        const locked = await lockAttribute(tx, workspace.workspaceId, row.id);

        const [updated] = await tx
          .update(attribute)
          .set({
            config: locked && input.config && nextConfig(locked, input.config),
            description: input.description,
            hidden: input.hidden,
            updatedAt: sql`now()`,
            ...(label !== undefined && attributeLabelColumns(label)),
          })
          .where(and(eq(attribute.workspaceId, workspace.workspaceId), eq(attribute.id, row.id)))
          .returning();

        if (!locked || !updated) {
          return null;
        }

        const changes = changedKeys(
          attributeSnapshotOf(locked),
          attributeSnapshotOf(updated),
          ATTRIBUTE_SNAPSHOT_KEYS,
        );

        const activityIds =
          changes === null
            ? []
            : await logAttributeChanges(tx, workspace, [{ changes, row: updated }]);

        return { activityIds, updated };
      }),
  );

  if (!written) {
    throw notFound("No such field in this workspace.");
  }

  return {
    activityIds: written.activityIds,
    attribute: toAttribute(written.updated, toCrmObject(object, dataSource)),
  };
};

export const undoAttributeChange = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  change: Extract<ConfigActivityBody, { kind: "attribute_updated" }>,
) => {
  const row = await lockAttribute(tx, workspace.workspaceId, change.attributeId);

  if (!row) {
    throw notFound("That field was deleted since.");
  }

  const undone = undoneKeys(attributeSnapshotOf(row), change, ATTRIBUTE_SNAPSHOT_KEYS, "The field");
  const { label } = undone.after;

  const [updated] = await withNameIndex(
    NAME_INDEXES.field,
    () => conflict(`Another field is called "${label ?? row.label}" now.`),
    () =>
      tx
        .update(attribute)
        .set({ ...undone.after, ...(label !== undefined && attributeLabelColumns(label)) })
        .where(and(eq(attribute.workspaceId, workspace.workspaceId), eq(attribute.id, row.id)))
        .returning(),
  );

  return logAttributeChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

export const deleteAttribute = async (workspace: WorkspaceContext, input: AttributeRefInput) => {
  const { object, row } = await requireAttributeOf(workspace.workspaceId, input);
  await db.transaction(async (tx) => {
    const [lockedObject] = await tx
      .select({ keyColumns: objects.keyColumns })
      .from(objects)
      .where(and(eq(objects.workspaceId, workspace.workspaceId), eq(objects.id, object.id)))
      .for("no key update");

    const locked = await lockAttribute(tx, workspace.workspaceId, row.id);

    if (!lockedObject || !locked) {
      throw notFound("No such field in this workspace.");
    }

    const problem = attributeDeleteProblem({
      missing: locked.missing,
      isPrimaryKey: isKeyColumn(lockedObject, locked.columnName),
      label: locked.label,
    });

    if (problem !== null) {
      throw badRequest(problem);
    }

    await tx
      .delete(attribute)
      .where(and(eq(attribute.workspaceId, workspace.workspaceId), eq(attribute.id, locked.id)));
  });

  return { deleted: true };
};

export const reorderAttributes = async (
  workspace: WorkspaceContext,
  input: ReorderAttributesInput,
) => {
  const object = await requireObjectRow(db, workspace.workspaceId, input.object);

  const activityIds = await db.transaction(async (tx) => {
    const locked = await tx
      .select()
      .from(attribute)
      .where(
        and(eq(attribute.workspaceId, workspace.workspaceId), eq(attribute.objectId, object.id)),
      )
      .orderBy(asc(attribute.position), asc(attribute.createdAt))
      .for("update");

    const { ids, moved, ordered } = planReorder(locked, input.attributes, {
      find: (ref) => findRef(locked, ref),
      label: (row) => row.label,
      noun: `field of ${object.labelPlural}`,
      unknown: (ref) => noSuchAttribute(object.labelPlural, locked, ref),
    });

    await tx
      .update(attribute)
      .set({ position: positionCase(attribute.id, ordered) })
      .where(and(eq(attribute.workspaceId, workspace.workspaceId), inArray(attribute.id, ids)));

    return await logAttributeChanges(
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
