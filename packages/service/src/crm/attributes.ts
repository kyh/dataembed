/**
 * Attribute metadata. On managed objects a core-typed attribute is a real column (DDL); on
 * connected databases every new attribute is overlay-stored in our database, and deleting a
 * connected column's attribute only removes the metadata — DDL never runs against a customer
 * database. Plugin types are always overlay-stored and need their plugin enabled.
 */
import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import type {
  CreateAttributeInput,
  UpdateAttributeInput,
} from "@repo/contract/object/object-schema";
import { and, eq, inArray, ne, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { nameKey } from "@repo/contract/workspace/display-name";

import { announceAfterResponse } from "../plugins/events";
import { isPluginEnabled } from "../plugins/installations";
import { getPlugin, resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertAdmin, assertScope } from "../workspace/workspace-context";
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
import { loadObjectSchema, requireObjectRow } from "./metadata";
import { attributeLabelKeysOf, insertAttributeRow } from "./metadata-store";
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
    input.objectId,
  );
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
  const takenLabels = await attributeLabelKeysOf(db, workspace.organizationId, object.id);
  if (takenLabels.has(nameKey(label))) {
    throw fieldLabelTaken(object.labelPlural, label);
  }
  /** One attempt; `taken` when a concurrent create claimed the slug first. */
  const attempt = async (skipSlugs: ReadonlySet<string>): Promise<SlugAttempt<AttributeRow>> => {
    const { position, slug } = await attributeSlotFor(db, object, label, input.slug, skipSlugs);
    try {
      const row = asColumn
        ? await addManagedColumnAttribute(db, {
            config: input.config,
            description: input.description ?? null,
            label,
            object,
            position,
            slug,
            source,
            type: definition,
          })
        : await insertAttributeRow(db, {
            config: parseAttributeConfig(definition, input.config),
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
  const created = toAttribute(outcome.result);
  announceAfterResponse({
    name: "attribute.created",
    payload: { attribute: created, object: toCrmObject(object, source) },
    workspace,
  });
  return { attribute: created };
};

const requireAttributeRow = async (organizationId: string, id: string) => {
  const row = await db.query.attribute.findFirst({ where: { id, organizationId } });
  if (!row) {
    throw notFound("No such attribute in this workspace.");
  }
  return row;
};

const optionValues = (config: AttributeConfig) =>
  (config.options ?? [])
    .map((option) => option.value)
    .toSorted()
    .join("\u0000");

/**
 * The config an update stores. A reference keeps its target; a connected column's options from
 * the database (enum labels or CHECK values) can be relabelled and recoloured but not added or
 * removed.
 */
const nextConfig = (row: AttributeRow, object: ObjectRow, config: AttributeConfig) => {
  const definition = requireFieldType(row.type);
  if (row.type === "record_reference") {
    const target = config.reference?.targetObjectId;
    if (target && target !== row.config.reference?.targetObjectId) {
      throw badRequest("A reference's target can't be changed; create a new attribute instead.");
    }
    return parseAttributeConfig(definition, { ...config, reference: row.config.reference });
  }
  const parsed = parseAttributeConfig(definition, config);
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

export const updateAttribute = async (workspace: WorkspaceContext, input: UpdateAttributeInput) => {
  assertScope(workspace, "schema:write");
  const row = await requireAttributeRow(workspace.organizationId, input.id);
  const object = await requireObjectRow(db, workspace.organizationId, row.objectId);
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
  return { attribute: toAttribute(updated) };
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
export const deleteAttribute = async (workspace: WorkspaceContext, id: string) => {
  assertScope(workspace, "schema:write");
  assertAdmin(workspace, "delete fields");
  const row = await requireAttributeRow(workspace.organizationId, id);
  if (row.isSystem) {
    throw badRequest("Built-in attributes can't be deleted.");
  }
  if (row.isPrimaryKey) {
    throw badRequest("Key columns can't be deleted.");
  }
  const object = await requireObjectRow(db, workspace.organizationId, row.objectId);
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

/** Sets display order: `ids[i]` gets position `i`. All ids must belong to one object. */
export const reorderAttributes = async (workspace: WorkspaceContext, ids: readonly string[]) => {
  assertScope(workspace, "schema:write");
  const rows = await db
    .select({ id: attribute.id, objectId: attribute.objectId })
    .from(attribute)
    .where(
      and(eq(attribute.organizationId, workspace.organizationId), inArray(attribute.id, [...ids])),
    );
  if (rows.length !== ids.length || new Set(rows.map((row) => row.objectId)).size !== 1) {
    throw badRequest("Reorder the attributes of one object of this workspace at a time.");
  }
  await db.transaction(async (tx) => {
    for (const [position, attributeId] of ids.entries()) {
      await tx.update(attribute).set({ position }).where(eq(attribute.id, attributeId));
    }
  });
  return { ok: true };
};
