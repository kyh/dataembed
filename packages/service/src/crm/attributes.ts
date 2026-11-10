// Every attribute is a column a sync found: deleting one only removes its metadata, no DDL.
import type { AttributeFields, ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import { findRef } from "@repo/contract/crm/attribute-ref";
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import type {
  AttributeRefInput,
  ReorderAttributesInput,
  UpdateAttributeInput,
} from "@repo/contract/object/object-schema";
import { isKeyColumn } from "@repo/contract/object/object-schema";
import { and, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { nameKey } from "@repo/contract/workspace/display-name";

import { bindColumn } from "../datasource/type-map";
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { logConfigActivity } from "./activity-log";
import type { FieldChanges } from "./config-changes";
import { changedFields, undoneFields } from "./config-changes";
import { mergeConfigPatch } from "./config-patch";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, listChanged, notFound } from "./errors";
import { parseAttributeConfig } from "./field-types";
import { loadObjectSchema, noSuchAttribute, resolveAttribute, resolveAttributes } from "./metadata";
import { fieldLabelTaken, NAME_INDEXES, storableLabel, violatesIndex } from "./names";

const requireFieldType = (type: string) => {
  const definition = registeredFieldType(type);
  if (!definition) {
    throw badRequest(`Unknown attribute type "${type}".`);
  }
  return definition;
};

const requireAttributeOf = async (organizationId: string, input: AttributeRefInput) => {
  const { attributes, dataSource, object } = await loadObjectSchema(
    db,
    organizationId,
    input.object,
  );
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

/** The only single selects a sync keeps; a text array's options are whatever people list. */
const optionsFromDatabase = (row: AttributeRow) =>
  row.type === "select" ||
  bindColumn({
    isArray: row.isArray,
    name: row.columnName,
    sourceType: row.sourceType,
  }).kind === "enum";

// A column's database options can be relabelled and recoloured, not added or removed, and are kept
// as the sync read them, however many (a country enum's 250 is past what an input may list).
const nextConfig = (row: AttributeRow, patch: UpdateAttributeInput["config"] = {}) => {
  const definition = requireFieldType(row.type);
  // The patch can't name a reference (its schema has none), so a reference keeps its target.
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

const ATTRIBUTE_FIELDS = ["config", "description", "isHidden", "label", "position"] as const;

const attributeFieldsOf = (row: AttributeRow): Required<AttributeFields> => ({
  config: row.config,
  description: row.description,
  isHidden: row.isHidden,
  label: row.label,
  position: row.position,
});

const lockAttribute = async (executor: DbExecutor, organizationId: string, id: string) => {
  const [row] = await executor
    .select()
    .from(attribute)
    .where(and(eq(attribute.organizationId, organizationId), eq(attribute.id, id)))
    .for("update");
  return row;
};

const logAttributeChanges = (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  changed: readonly { changes: FieldChanges<AttributeFields>; row: AttributeRow }[],
  revertsId?: string,
) =>
  logConfigActivity(
    executor,
    workspace,
    changed.map(({ changes, row }) => ({
      body: { ...changes, attributeId: row.id, kind: "attribute_updated", name: row.label },
      objectId: row.objectId,
      recordId: null,
      revertsId,
    })),
  );

export const updateAttribute = async (workspace: WorkspaceContext, input: UpdateAttributeInput) => {
  const { dataSource, object, row } = await requireAttributeOf(workspace.organizationId, input);
  const label =
    input.label === undefined ? row.label : storableLabel(input.label, "A field's name");
  let written: { activityIds: string[]; updated: AttributeRow } | null;
  try {
    written = await db.transaction(async (tx) => {
      const locked = await lockAttribute(tx, workspace.organizationId, row.id);
      const [updated] = await tx
        .update(attribute)
        .set({
          config: input.config ? nextConfig(row, input.config) : row.config,
          description: input.description === undefined ? row.description : input.description,
          isHidden: input.isHidden ?? row.isHidden,
          label,
          labelKey: nameKey(label),
        })
        .where(
          and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)),
        )
        .returning();
      if (!locked || !updated) {
        return null;
      }
      const changes = changedFields(
        attributeFieldsOf(locked),
        attributeFieldsOf(updated),
        ATTRIBUTE_FIELDS,
      );
      const activityIds =
        changes === null
          ? []
          : await logAttributeChanges(tx, workspace, [{ changes, row: updated }]);
      return { activityIds, updated };
    });
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.field)
      ? fieldLabelTaken(object.labelPlural, label)
      : error;
  }
  if (!written) {
    throw notFound("No such attribute in this workspace.");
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
  const row = await lockAttribute(tx, workspace.organizationId, change.attributeId);
  if (!row) {
    throw notFound("That field was deleted since.");
  }
  const undone = undoneFields(attributeFieldsOf(row), change, ATTRIBUTE_FIELDS);
  if (undone === null) {
    throw conflict("The field changed again since, so there is nothing left to undo.");
  }
  const { label } = undone.after;
  let updated: AttributeRow | undefined;
  try {
    [updated] = await tx
      .update(attribute)
      .set({ ...undone.after, ...(label !== undefined && { labelKey: nameKey(label) }) })
      .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)))
      .returning();
  } catch (error) {
    throw label !== undefined && violatesIndex(error, NAME_INDEXES.field)
      ? conflict(`Another field is called "${label}" now.`)
      : error;
  }
  return logAttributeChanges(tx, workspace, [{ changes: undone, row: updated ?? row }], entryId);
};

const assertNotReferenced = async (organizationId: string, row: AttributeRow) => {
  const referencing = await db
    .select({ label: attribute.label, objectLabel: crmObject.labelPlural })
    .from(attribute)
    .innerJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, attribute.organizationId),
        eq(crmObject.id, attribute.objectId),
      ),
    )
    .where(
      and(
        eq(attribute.organizationId, organizationId),
        eq(attribute.type, "record_reference"),
        ne(attribute.id, row.id),
        sql`${attribute.config} -> 'reference' ->> 'targetObjectId' = ${row.objectId}`,
        sql`${attribute.config} -> 'reference' -> 'targetColumns' @> jsonb_build_array(${row.columnName}::text)`,
      ),
    );
  if (referencing.length > 0) {
    const names = referencing.map((reference) => `${reference.objectLabel} › ${reference.label}`);
    const one = names.length === 1;
    throw conflict(
      `${names.join(", ")} ${one ? "points" : "point"} at ${row.label}. Delete ${one ? "that field" : "those fields"} first.`,
    );
  }
};

export const deleteAttribute = async (workspace: WorkspaceContext, input: AttributeRefInput) => {
  const { object, row } = await requireAttributeOf(workspace.organizationId, input);
  if (isKeyColumn(object, row.columnName)) {
    throw badRequest("Key columns can't be deleted.");
  }
  await assertNotReferenced(workspace.organizationId, row);
  await db
    .delete(attribute)
    .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)));
  return { deleted: true };
};

// A duplicate is the list's own mistake; an unknown or missing attribute means the list changed
// since the caller read it (`LIST_CHANGED_REASON`).
export const reorderAttributes = async (
  workspace: WorkspaceContext,
  input: ReorderAttributesInput,
) => {
  const { attributes, object } = await loadObjectSchema(db, workspace.organizationId, input.object);
  const unknown = input.attributes.find((ref) => findRef(attributes, ref) === null);
  if (unknown !== undefined) {
    throw listChanged(noSuchAttribute(object.labelPlural, attributes, unknown));
  }
  const ordered = resolveAttributes(object.labelPlural, attributes, input.attributes);
  if (ordered.length !== attributes.length) {
    throw listChanged(
      `Name every attribute of ${object.labelPlural} in its new order: ${attributes.length} of them, not ${ordered.length}.`,
    );
  }
  const positions = ordered.map((row, position) => sql`WHEN ${row.id}::uuid THEN ${position}`);
  const activityIds = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ id: attribute.id, position: attribute.position })
      .from(attribute)
      .where(
        and(
          eq(attribute.organizationId, workspace.organizationId),
          eq(attribute.objectId, object.id),
        ),
      )
      .for("update");
    const before = new Map(locked.map((row) => [row.id, row.position]));
    await tx
      .update(attribute)
      .set({ position: sql`(CASE ${attribute.id} ${sql.join(positions, sql` `)} END)::integer` })
      .where(
        and(
          eq(attribute.organizationId, workspace.organizationId),
          inArray(
            attribute.id,
            ordered.map((row) => row.id),
          ),
        ),
      );
    return await logAttributeChanges(
      tx,
      workspace,
      ordered.flatMap((row, position) => {
        const was = before.get(row.id);
        return was === undefined || was === position
          ? []
          : [{ changes: { after: { position }, before: { position: was } }, row }];
      }),
    );
  });
  return { activityIds, ok: true };
};
