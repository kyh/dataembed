/**
 * Attribute metadata. On managed objects a core-typed attribute is a real column (DDL); on
 * connected databases every new attribute is overlay-stored in our database, and deleting a
 * connected column's attribute only removes the metadata — DDL never runs against a customer
 * database. Plugin types are always overlay-stored and need their plugin enabled. Attributes are
 * named by id, slug or label, on an object named by id or slug.
 */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { ATTRIBUTES_CHANGED_REASON } from "@repo/contract/error-data";
import type {
  AttributeRefInput,
  CreateAttributeInput,
  ReorderAttributesInput,
  UpdateAttributeInput,
} from "@repo/contract/object/object-schema";
import { and, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { ORPCError } from "@orpc/server";

import { announceAfterResponse } from "../plugins/events";
import { isPluginEnabled } from "../plugins/installation-store";
import { getPlugin, resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { mergeConfigPatch } from "./config-patch";
import type { AttributeRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import { badRequest, conflict, notFound } from "./errors";
import type { FieldTypeDefinition } from "./field-types";
import { parseAttributeConfig } from "./field-types";
import {
  addManagedColumnAttribute,
  attributeSlotFor,
  attributeSlugConflict,
  dropManagedColumn,
  isSlugTaken,
} from "./managed-objects";
import {
  findAttribute,
  loadObjectSchema,
  noSuchAttribute,
  requireObjectRow,
  resolveAttribute,
  resolveAttributes,
} from "./metadata";
import { attributeNamesOf, insertAttributeRow } from "./metadata-store";
import { fieldLabelTaken, NAME_INDEXES, storableLabel, violatesIndex } from "./names";
import type { SlugAttempt } from "./slugs";
import { createWithSlug } from "./slugs";

/** A field type by id; BAD_REQUEST for types nothing registered. */
const requireFieldType = (type: string) => {
  const definition = resolveFieldType(type);
  if (!definition) {
    throw badRequest(`Unknown attribute type "${type}".`);
  }
  return definition;
};

const assertPluginEnabled = async (organizationId: string, definition: FieldTypeDefinition) => {
  if (definition.pluginId && !(await isPluginEnabled(organizationId, definition.pluginId))) {
    const name = getPlugin(definition.pluginId)?.manifest.name ?? definition.pluginId;
    throw badRequest(`Turn on the ${name} plugin to add ${definition.label} attributes.`);
  }
};

const isManagedObject = (object: ObjectRow) => object.origin === "managed";

export const createAttribute = async (workspace: WorkspaceContext, input: CreateAttributeInput) => {
  assertScope(workspace, "schema:write");
  const { dataSource: source, object } = await loadObjectSchema(
    db,
    workspace.organizationId,
    input.object,
  );
  const { reference, ...config } = input.config;
  const target = reference
    ? await requireObjectRow(db, workspace.organizationId, reference.targetObject)
    : null;
  const definition = requireFieldType(input.type);
  await assertPluginEnabled(workspace.organizationId, definition);
  const asColumn = isManagedObject(object) && definition.managedColumn !== null;
  if (definition.type === "record_reference" && !asColumn) {
    throw badRequest(
      "References on connected tables come from their foreign keys; they can't be added here.",
    );
  }
  if (!asColumn && object.primaryKey === null) {
    throw badRequest("Set a key for this object first: its records need ids to hold values.");
  }
  const label = storableLabel(input.label, "A field's name");
  // Checked before any DDL; the unique index decides a race with another create.
  const { labelKeys } = await attributeNamesOf(db, workspace.organizationId, object.id);
  if (labelKeys.has(nameKey(label))) {
    throw fieldLabelTaken(object.labelPlural, label);
  }
  /** One attempt; `taken` when a concurrent create claimed the slug first. */
  const attempt = async (skipSlugs: ReadonlySet<string>): Promise<SlugAttempt<AttributeRow>> => {
    const { position, slug } = await attributeSlotFor(db, object, label, input.slug, skipSlugs);
    try {
      const row = asColumn
        ? await addManagedColumnAttribute(db, {
            config,
            description: input.description ?? null,
            label,
            object,
            position,
            referenceTo: target ?? undefined,
            slug,
            source,
            type: definition,
          })
        : await insertAttributeRow(db, {
            config: parseAttributeConfig(definition, config),
            description: input.description ?? null,
            label,
            objectId: object.id,
            organizationId: workspace.organizationId,
            position,
            slug,
            storage: "overlay",
            type: definition.type,
          });
      return { result: row, taken: null };
    } catch (error) {
      if (violatesIndex(error, NAME_INDEXES.field)) {
        throw fieldLabelTaken(object.labelPlural, label);
      }
      if (isSlugTaken(error)) {
        return { result: null, taken: slug };
      }
      throw error;
    }
  };
  // A derived slug that loses a race ("Score" thrice at once) moves on to the next free one.
  const outcome = await createWithSlug(input.slug !== undefined, attempt);
  if (!outcome.result) {
    throw attributeSlugConflict(object, outcome.taken ?? input.slug ?? label);
  }
  const projected = toCrmObject(object, source);
  const created = toAttribute(outcome.result, projected);
  announceAfterResponse({
    name: "attribute.created",
    payload: { attribute: created, object: projected },
    workspace,
  });
  return { attribute: created };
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
 * The config an update stores: the patch merged into the stored config (see `mergeConfigPatch`),
 * validated as a whole. A reference keeps its target; a connected column's options from the
 * database (enum labels or CHECK values) can be relabelled and recoloured but not added or
 * removed.
 */
const nextConfig = (
  row: AttributeRow,
  object: ObjectRow,
  patch: UpdateAttributeInput["config"],
) => {
  // The patch can't name a reference (its schema has none), so a reference keeps its target.
  const parsed = parseAttributeConfig(
    requireFieldType(row.type),
    mergeConfigPatch(row.config, patch),
  );
  // Options read from the database (enum labels, CHECK lists); free-form columns have none.
  const fixedOptions =
    row.storage === "column" && !isManagedObject(object) && (row.config.options?.length ?? 0) > 0;
  if (fixedOptions && parsed.options && optionValues(parsed) !== optionValues(row.config)) {
    throw badRequest(
      "This column's options come from the database: rename or recolor them, but keep the same values.",
    );
  }
  return parsed;
};

/** Renames, describes, hides or reconfigures an attribute (its config by patch). */
export const updateAttribute = async (workspace: WorkspaceContext, input: UpdateAttributeInput) => {
  assertScope(workspace, "schema:write");
  const { dataSource, object, row } = await requireAttributeOf(workspace.organizationId, input);
  const label =
    input.label === undefined ? row.label : storableLabel(input.label, "A field's name");
  let updated: AttributeRow | undefined;
  try {
    [updated] = await db
      .update(attribute)
      .set({
        config: input.config ? nextConfig(row, object, input.config) : row.config,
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
 * Deletes an attribute. Managed columns are dropped; connected columns are only forgotten;
 * overlay values go with the attribute. Built-in and key attributes can't be deleted, nor a
 * column other objects' references point at.
 */
export const deleteAttribute = async (workspace: WorkspaceContext, input: AttributeRefInput) => {
  assertScope(workspace, "schema:write");
  const { object, row } = await requireAttributeOf(workspace.organizationId, input);
  if (row.isSystem) {
    throw badRequest("Built-in attributes can't be deleted.");
  }
  if (row.isPrimaryKey) {
    throw badRequest("Key columns can't be deleted.");
  }
  if (row.columnName) {
    await assertNotReferenced(workspace.organizationId, row);
  }
  if (isManagedObject(object) && row.storage === "column" && row.columnName) {
    await dropManagedColumn(object, row.columnName);
  }
  await db
    .delete(attribute)
    .where(and(eq(attribute.organizationId, workspace.organizationId), eq(attribute.id, row.id)));
  return { deleted: true };
};

/** The BAD_REQUEST of an attribute order that isn't the object's attributes as they are now. */
const attributesChanged = (message: string) =>
  new ORPCError("BAD_REQUEST", { data: { reason: ATTRIBUTES_CHANGED_REASON }, message });

/**
 * Sets an object's attribute order: the `i`-th attribute named gets position `i`. Every attribute
 * of the object must be named, each once. A list that names an attribute twice is BAD_REQUEST
 * (the list's own mistake, whatever its length). One that names an attribute the object doesn't
 * have, or not as many as it has (one was deleted or added since the caller read them), is
 * BAD_REQUEST with `data.reason` `ATTRIBUTES_CHANGED_REASON`.
 */
export const reorderAttributes = async (
  workspace: WorkspaceContext,
  input: ReorderAttributesInput,
) => {
  assertScope(workspace, "schema:write");
  const { attributes, object } = await loadObjectSchema(db, workspace.organizationId, input.object);
  const unknown = input.attributes.find((ref) => findAttribute(attributes, ref) === undefined);
  if (unknown !== undefined) {
    throw attributesChanged(noSuchAttribute(object.labelPlural, attributes, unknown));
  }
  const ordered = resolveAttributes(object.labelPlural, attributes, input.attributes);
  if (ordered.length !== attributes.length) {
    throw attributesChanged(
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
