/**
 * Saved table views. A view's config is stored whole as jsonb, its attributes by id (an input may
 * name them by id, slug or label), and sanitized against the object's attributes on every read
 * and write: references to deleted attributes are dropped, filters keep only conditions the
 * attribute's current type takes, and sorts keep only column-stored attributes (overlay
 * attributes are not sortable). An update's config is a patch merged into the stored one.
 */
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import type {
  CreateViewInput,
  UpdateViewInput,
  View,
  ViewConfig,
  ViewRefInput,
} from "@repo/contract/crm/view-schema";
import { emptyViewConfig, viewConfigSchema } from "@repo/contract/crm/view-schema";
import { and, asc, eq, inArray, max } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { view } from "@repo/db/drizzle-schema";

import { resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { mergeConfigPatch } from "./config-patch";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, ObjectRow, ViewRow } from "./dto";
import { toView } from "./dto";
import { badRequest, notFound, parseOrBadRequest } from "./errors";
import { keptCondition } from "./filter-operators";
import {
  isColumnAttribute,
  loadAttributeRows,
  requireObjectRow,
  resolveAttribute,
} from "./metadata";

/**
 * Drops references to attributes the object no longer has, filters that can no longer run (on
 * vanished columns, or with an operator or value the attribute's current type doesn't take —
 * its column type changed upstream), the values of select options since removed (`keptCondition`),
 * and sorts on anything but live columns (overlay attributes are not sortable). Saved views keep
 * loading whatever happened to their attributes.
 */
const sanitizeViewConfig = (
  config: ViewConfig,
  attributes: readonly AttributeRow[],
): ViewConfig => {
  const byId = new Map(attributes.map((row) => [row.id, row]));
  const sortable = (attributeId: string) => {
    const row = byId.get(attributeId);
    return row !== undefined && isColumnAttribute(row);
  };
  const kept = (condition: FilterCondition): FilterCondition[] => {
    const row = byId.get(condition.attributeId);
    const variant = row ? resolveFieldType(row.type)?.filterVariant : undefined;
    if (row === undefined || variant === undefined) {
      return [];
    }
    const filterable = row.storage === "overlay" || isColumnAttribute(row);
    const still = filterable ? keptCondition(row, variant, condition) : null;
    return still ? [still] : [];
  };
  return {
    columns: config.columns.filter((column) => byId.has(column.attributeId)),
    filter: {
      conditions: config.filter.conditions.flatMap(kept),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    sorts: config.sorts.filter((sort) => sortable(sort.attributeId)),
  };
};

/**
 * A config as given, its attributes named by id: BAD_REQUEST for a reference that names none of
 * the object's attributes (or several), or a column given twice.
 */
const withAttributeIds = (
  object: Pick<ObjectRow, "labelPlural">,
  attributes: readonly AttributeRow[],
  config: ViewConfig,
): ViewConfig => {
  const idOf = (ref: string) => resolveAttribute(object.labelPlural, attributes, ref).id;
  const columnIds = new Set<string>();
  return {
    ...config,
    columns: config.columns.map((column) => {
      const attributeId = idOf(column.attributeId);
      if (columnIds.has(attributeId)) {
        throw badRequest("Each attribute can appear in a view once.");
      }
      columnIds.add(attributeId);
      return { ...column, attributeId };
    }),
    filter: {
      conditions: config.filter.conditions.map((condition) => ({
        ...condition,
        attributeId: idOf(condition.attributeId),
      })),
      join: config.filter.join,
    },
    sorts: config.sorts.map((sort) => ({ ...sort, attributeId: idOf(sort.attributeId) })),
  };
};

/** A stored config, parsed (an unreadable one falls back to the empty view) and sanitized. */
const readViewConfig = (row: ViewRow, attributes: readonly AttributeRow[]) => {
  const parsed = viewConfigSchema.safeParse(row.config);
  return sanitizeViewConfig(parsed.success ? parsed.data : emptyViewConfig(), attributes);
};

/** Objects' view rows, each object's in order (`toViews` turns them into what clients see). */
export const loadViewRows = (
  executor: DbExecutor,
  organizationId: string,
  objectIds: readonly string[],
) =>
  executor
    .select()
    .from(view)
    .where(and(eq(view.organizationId, organizationId), inArray(view.objectId, [...objectIds])))
    .orderBy(asc(view.position), asc(view.createdAt));

/**
 * Objects' views, each object's in order, as clients see them, by object id (every object of
 * `attributesByObject`, whose attributes sanitize its views' configs, has an entry).
 */
export const listViewsByObject = async (
  executor: DbExecutor,
  organizationId: string,
  attributesByObject: ReadonlyMap<string, readonly AttributeRow[]>,
) => {
  const byObject = new Map<string, View[]>([...attributesByObject.keys()].map((id) => [id, []]));
  if (byObject.size === 0) {
    return byObject;
  }
  for (const row of await loadViewRows(executor, organizationId, [...byObject.keys()])) {
    const attributes = attributesByObject.get(row.objectId) ?? [];
    byObject.get(row.objectId)?.push(toView(row, readViewConfig(row, attributes)));
  }
  return byObject;
};

/** One object's view rows as clients see them, each config sanitized with its `attributes`. */
export const toViews = (rows: readonly ViewRow[], attributes: readonly AttributeRow[]) =>
  rows.map((row) => toView(row, readViewConfig(row, attributes)));

/** An object's views in order, as clients see them. */
export const listViews = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  attributes: readonly AttributeRow[],
) => toViews(await loadViewRows(executor, organizationId, [objectId]), attributes);

const nextPosition = async (executor: DbExecutor, organizationId: string, objectId: string) => {
  const [row] = await executor
    .select({ position: max(view.position) })
    .from(view)
    .where(and(eq(view.organizationId, organizationId), eq(view.objectId, objectId)));
  return (row?.position ?? -1) + 1;
};

interface InsertViewOptions {
  config: ViewConfig;
  createdBy: string | null;
  name: string;
  objectId: string;
  organizationId: string;
}

/** Inserts a view at the end of the object's list. */
const insertView = async (executor: DbExecutor, options: InsertViewOptions) => {
  const [row] = await executor
    .insert(view)
    .values({
      config: options.config,
      createdBy: options.createdBy,
      name: options.name,
      objectId: options.objectId,
      organizationId: options.organizationId,
      position: await nextPosition(executor, options.organizationId, options.objectId),
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the view returned no row.");
  }
  return row;
};

/** Every object starts with an "All <plural>" view. */
export const insertDefaultView = (
  executor: DbExecutor,
  options: Omit<InsertViewOptions, "config" | "name"> & { labelPlural: string },
) =>
  insertView(executor, {
    config: emptyViewConfig(),
    createdBy: options.createdBy,
    name: `All ${options.labelPlural.toLowerCase()}`,
    objectId: options.objectId,
    organizationId: options.organizationId,
  });

/** A view of the workspace by id; NOT_FOUND otherwise. */
export const requireViewRow = async (organizationId: string, id: string) => {
  const row = await db.query.view.findFirst({ where: { id, organizationId } });
  if (!row) {
    throw notFound("No such view in this workspace.");
  }
  return row;
};

/**
 * The view an input names on its object: by id, or by name (case-insensitively) when only one of
 * the object's views has it, with how many views the object has. NOT_FOUND naming the object's
 * views, or BAD_REQUEST with the ids of the views that share the name.
 */
const resolveViewRow = async (organizationId: string, ref: ViewRefInput) => {
  const object = await requireObjectRow(db, organizationId, ref.object);
  const rows = await db.query.view.findMany({
    orderBy: { position: "asc" },
    where: { objectId: object.id, organizationId },
  });
  const byId = rows.find((row) => row.id === ref.view);
  if (byId) {
    return { object, row: byId, siblings: rows.length };
  }
  const name = ref.view.toLowerCase();
  const named = rows.filter((row) => row.name.toLowerCase() === name);
  const [only] = named;
  if (only && named.length === 1) {
    return { object, row: only, siblings: rows.length };
  }
  if (named.length > 1) {
    throw badRequest(
      `${named.length} views of ${object.labelPlural} are named "${ref.view}": name it by id (${named.map((row) => row.id).join(", ")}).`,
    );
  }
  throw notFound(
    `${object.labelPlural} has no view "${ref.view}". Its views: ${rows.map((row) => row.name).join(", ")}.`,
  );
};

export const createView = async (workspace: WorkspaceContext, input: CreateViewInput) => {
  assertScope(workspace, "schema:write");
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  const attributes = await loadAttributeRows(db, workspace.organizationId, object.id);
  const config = sanitizeViewConfig(
    withAttributeIds(object, attributes, input.config ?? emptyViewConfig()),
    attributes,
  );
  const row = await insertView(db, {
    config,
    createdBy: workspace.userId,
    name: input.name,
    objectId: object.id,
    organizationId: workspace.organizationId,
  });
  return { view: toView(row, config) };
};

/**
 * Renames a view and changes the parts of its config the patch names (see `mergeConfigPatch`);
 * the rest of the stored config is kept.
 */
export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  assertScope(workspace, "schema:write");
  const { object, row: existing } = await resolveViewRow(workspace.organizationId, input);
  const attributes = await loadAttributeRows(db, workspace.organizationId, existing.objectId);
  const stored = readViewConfig(existing, attributes);
  const config = sanitizeViewConfig(
    withAttributeIds(
      object,
      attributes,
      parseOrBadRequest(viewConfigSchema, mergeConfigPatch(stored, input.config), "view config"),
    ),
    attributes,
  );
  const [row] = await db
    .update(view)
    .set({ config, name: input.name ?? existing.name })
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.id, existing.id)))
    .returning();
  if (!row) {
    throw notFound("No such view in this workspace.");
  }
  return { view: toView(row, config) };
};

export const deleteView = async (workspace: WorkspaceContext, ref: ViewRefInput) => {
  assertScope(workspace, "schema:write");
  const { row: existing, siblings } = await resolveViewRow(workspace.organizationId, ref);
  if (siblings <= 1) {
    throw badRequest("An object needs at least one view.");
  }
  await db
    .delete(view)
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.id, existing.id)));
  return { deleted: true };
};

/**
 * The sanitized config of a view (`requireViewRow`) a list of `objectId`'s records names
 * (`records.list`); BAD_REQUEST when it is another object's.
 */
export const objectViewConfig = (
  row: ViewRow,
  objectId: string,
  attributes: readonly AttributeRow[],
) => {
  if (row.objectId !== objectId) {
    throw badRequest("That view belongs to another object.");
  }
  return readViewConfig(row, attributes);
};
