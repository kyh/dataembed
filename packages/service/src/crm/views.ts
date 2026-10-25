/**
 * Saved table views. A view's config is stored whole as jsonb and sanitized against the object's
 * attributes on every read and write: references to deleted attributes are dropped, filters keep
 * only conditions the attribute's current type takes, and sorts keep only column-stored
 * attributes (overlay attributes are not sortable).
 */
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { emptyViewConfig, viewConfigSchema } from "@repo/contract/crm/view-schema";
import type { CreateViewInput, UpdateViewInput } from "@repo/contract/view/view-contract";
import { and, asc, count, eq, max } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { view } from "@repo/db/drizzle-schema";

import { resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, ViewRow } from "./dto";
import { toView } from "./dto";
import { badRequest, notFound } from "./errors";
import { isOperatorAllowed, isValueAllowed } from "./filter-operators";
import { isColumnAttribute, loadAttributeRows, requireObjectRow } from "./metadata";

/**
 * Drops references to attributes the object no longer has, filters that can no longer run (on
 * vanished columns, or with an operator or value the attribute's current type doesn't take —
 * its column type changed upstream), and sorts on anything but live columns (overlay attributes
 * are not sortable). Saved views keep loading whatever happened to their attributes.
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
  const filterable = (condition: FilterCondition) => {
    const row = byId.get(condition.attributeId);
    const variant = row ? resolveFieldType(row.type)?.filterVariant : undefined;
    return (
      row !== undefined &&
      variant !== undefined &&
      (row.storage === "overlay" || isColumnAttribute(row)) &&
      isOperatorAllowed(row.type, variant, condition.operator) &&
      isValueAllowed(variant, condition)
    );
  };
  return {
    columns: config.columns.filter((column) => byId.has(column.attributeId)),
    filter: {
      conditions: config.filter.conditions.filter(filterable),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    search: config.search,
    sorts: config.sorts.filter((sort) => sortable(sort.attributeId)),
  };
};

/** A stored config, parsed (an unreadable one falls back to the empty view) and sanitized. */
const readViewConfig = (row: ViewRow, attributes: readonly AttributeRow[]) => {
  const parsed = viewConfigSchema.safeParse(row.config);
  return sanitizeViewConfig(parsed.success ? parsed.data : emptyViewConfig(), attributes);
};

/** An object's views in order, as clients see them. */
export const listViews = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  attributes: readonly AttributeRow[],
) => {
  const rows = await executor
    .select()
    .from(view)
    .where(and(eq(view.organizationId, organizationId), eq(view.objectId, objectId)))
    .orderBy(asc(view.position), asc(view.createdAt));
  return rows.map((row) => toView(row, readViewConfig(row, attributes)));
};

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

const requireViewRow = async (organizationId: string, id: string) => {
  const row = await db.query.view.findFirst({ where: { id, organizationId } });
  if (!row) {
    throw notFound("No such view in this workspace.");
  }
  return row;
};

export const createView = async (workspace: WorkspaceContext, input: CreateViewInput) => {
  assertScope(workspace, "schema:write");
  const object = await requireObjectRow(db, workspace.organizationId, input.objectId);
  const attributes = await loadAttributeRows(db, workspace.organizationId, object.id);
  const config = sanitizeViewConfig(input.config ?? emptyViewConfig(), attributes);
  const row = await insertView(db, {
    config,
    createdBy: workspace.userId,
    name: input.name,
    objectId: object.id,
    organizationId: workspace.organizationId,
  });
  return { view: toView(row, config) };
};

export const updateView = async (workspace: WorkspaceContext, input: UpdateViewInput) => {
  assertScope(workspace, "schema:write");
  const existing = await requireViewRow(workspace.organizationId, input.id);
  const attributes = await loadAttributeRows(db, workspace.organizationId, existing.objectId);
  const config = sanitizeViewConfig(
    input.config ?? readViewConfig(existing, attributes),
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

export const deleteView = async (workspace: WorkspaceContext, id: string) => {
  assertScope(workspace, "schema:write");
  const existing = await requireViewRow(workspace.organizationId, id);
  const [siblings] = await db
    .select({ total: count() })
    .from(view)
    .where(
      and(eq(view.organizationId, workspace.organizationId), eq(view.objectId, existing.objectId)),
    );
  if ((siblings?.total ?? 0) <= 1) {
    throw badRequest("An object needs at least one view.");
  }
  await db
    .delete(view)
    .where(and(eq(view.organizationId, workspace.organizationId), eq(view.id, existing.id)));
  return { deleted: true };
};

/** A view of `objectId` by id (for `records.list`), with its sanitized config. */
export const requireObjectView = async (
  organizationId: string,
  objectId: string,
  viewId: string,
  attributes: readonly AttributeRow[],
) => {
  const row = await requireViewRow(organizationId, viewId);
  if (row.objectId !== objectId) {
    throw badRequest("That view belongs to another object.");
  }
  return readViewConfig(row, attributes);
};
