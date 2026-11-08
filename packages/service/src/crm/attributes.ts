/**
 * Attribute metadata. Every attribute is a column of its table: the columns come from its
 * database (a sync), and deleting an attribute only removes the metadata — no DDL runs here.
 * Attributes are named by id, slug or label, on an object named by id or slug.
 */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import type {
  AttributeRefInput,
  ReorderAttributesInput,
  UpdateAttributeInput,
} from "@repo/contract/object/object-schema";
import { and, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { nameKey } from "@repo/contract/workspace/display-name";

import { postgresTypeMap } from "../datasource/postgres/type-map";
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { mergeConfigPatch } from "./config-patch";
import type { AttributeRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, listChanged, notFound } from "./errors";
import { parseAttributeConfig } from "./field-types";
import {
  findAttribute,
  loadObjectSchema,
  noSuchAttribute,
  resolveAttribute,
  resolveAttributes,
} from "./metadata";
import { fieldLabelTaken, NAME_INDEXES, storableLabel, violatesIndex } from "./names";

/** A field type by id; BAD_REQUEST for types nothing registered. */
const requireFieldType = (type: string) => {
  const definition = registeredFieldType(type);
  if (!definition) {
    throw badRequest(`Unknown attribute type "${type}".`);
  }
  return definition;
};

/** An attribute of an object, both named as an input names them; NOT_FOUND / BAD_REQUEST. */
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

/**
 * Whether a column's options are the database's: an enum's labels, or a `CHECK … IN` list. Those
 * are the only single selects a sync keeps (it turns one whose list is gone back into its
 * column's type); a multi-select is the database's only over an enum array, while a text array's
 * options are whatever people list.
 */
const optionsFromDatabase = (row: AttributeRow) =>
  row.type === "select" ||
  postgresTypeMap.bindColumn({
    isArray: row.isArray,
    name: row.columnName,
    sourceType: row.sourceType,
  }).kind === "enum";

/**
 * The config an update stores: the patch merged into the stored config (see `mergeConfigPatch`),
 * validated as a whole. A reference keeps its target; a column's options from the database
 * (`optionsFromDatabase`) can be relabelled and recoloured but not added or removed, and are
 * kept as the sync read them, however many the database has (a country enum's 250 is past what
 * an input may list).
 */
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

/** Renames, describes, hides or reconfigures an attribute (its config by patch). */
export const updateAttribute = async (workspace: WorkspaceContext, input: UpdateAttributeInput) => {
  const { dataSource, object, row } = await requireAttributeOf(workspace.organizationId, input);
  const label =
    input.label === undefined ? row.label : storableLabel(input.label, "A field's name");
  let updated: AttributeRow | undefined;
  try {
    [updated] = await db
      .update(attribute)
      .set({
        config: input.config ? nextConfig(row, input.config) : row.config,
        description: input.description === undefined ? row.description : input.description,
        isHidden: input.isHidden ?? row.isHidden,
        label,
        labelKey: nameKey(label),
      })
      .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)))
      .returning();
  } catch (error) {
    throw violatesIndex(error, NAME_INDEXES.field)
      ? fieldLabelTaken(object.labelPlural, label)
      : error;
  }
  if (!updated) {
    throw notFound("No such attribute in this workspace.");
  }
  return { attribute: toAttribute(updated, toCrmObject(object, dataSource)) };
};

/**
 * CONFLICT when reference attributes (on any object) target this attribute's column: deleting it
 * would leave them pointing at nothing. Names each one.
 */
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

/**
 * Forgets an attribute (its column stays in the database). Key attributes can't be deleted, nor a
 * column other objects' references point at.
 */
export const deleteAttribute = async (workspace: WorkspaceContext, input: AttributeRefInput) => {
  const { row } = await requireAttributeOf(workspace.organizationId, input);
  if (row.isPrimaryKey) {
    throw badRequest("Key columns can't be deleted.");
  }
  await assertNotReferenced(workspace.organizationId, row);
  await db
    .delete(attribute)
    .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)));
  return { deleted: true };
};

/**
 * Sets an object's attribute order: the `i`-th attribute named gets position `i`. Every attribute
 * of the object must be named, each once. A list that names an attribute twice is BAD_REQUEST
 * (the list's own mistake, whatever its length). One that names an attribute the object doesn't
 * have, or not as many as it has (one was deleted or added since the caller read them), is
 * BAD_REQUEST with `data.reason` `LIST_CHANGED_REASON` (`listChanged`).
 */
export const reorderAttributes = async (
  workspace: WorkspaceContext,
  input: ReorderAttributesInput,
) => {
  const { attributes, object } = await loadObjectSchema(db, workspace.organizationId, input.object);
  const unknown = input.attributes.find((ref) => findAttribute(attributes, ref) === undefined);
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
  await db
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
  return { ok: true };
};
