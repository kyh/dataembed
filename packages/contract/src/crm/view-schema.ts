import { z } from "zod";

import type { Attribute, FilterVariant } from "./attribute-schema";
import { isColumnAttribute } from "./attribute-schema";
import { keptCondition } from "./filter-conditions";
import type { FilterCondition } from "./filter-schema";
import { filterGroupSchema, filterJoinSchema, sortListSchema } from "./filter-schema";
import { attributeRefSchema, objectRefSchema } from "./ref-schema";

const viewColumnSchema = z.object({
  attributeId: attributeRefSchema,
  hidden: z.boolean().default(false),
  pinned: z.enum(["left", "right"]).optional(),
  width: z.number().int().min(40).max(1200).optional(),
});
export type ViewColumn = z.infer<typeof viewColumnSchema>;

export const rowHeightSchema = z.enum(["short", "medium", "tall", "extra-tall"]);
export type RowHeight = z.infer<typeof rowHeightSchema>;

const viewColumnsSchema = z
  .array(viewColumnSchema)
  .max(500)
  .refine(
    (columns) => new Set(columns.map((column) => column.attributeId)).size === columns.length,
    "Each attribute can appear in a view once",
  );

/**
 * A saved table view, persisted whole as jsonb with attribute ids (a view's input may name
 * attributes by slug or label; the service stores their ids). Column order is array order;
 * attributes not listed render after the listed ones, visible. Unknown attribute ids are dropped
 * on read.
 */
export const viewConfigSchema = z.object({
  columns: viewColumnsSchema.default([]),
  filter: filterGroupSchema.default({ conditions: [], join: "and" }),
  rowHeight: rowHeightSchema.default("short"),
  sorts: sortListSchema.default([]),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;

/**
 * A change to a view's config: what it names replaces the stored part, and the rest stays
 * (`filter.join` alone keeps the conditions; columns, sorts and lists replace as a whole). No
 * part has a default, so a patch never resets what it leaves out.
 */
export const viewConfigPatchSchema = z.object({
  columns: viewColumnsSchema.optional(),
  filter: z
    .object({
      conditions: filterGroupSchema.shape.conditions.optional(),
      join: filterJoinSchema.optional(),
    })
    .optional(),
  rowHeight: rowHeightSchema.optional(),
  sorts: sortListSchema.optional(),
});

export const emptyViewConfig = (): ViewConfig => ({
  columns: [],
  filter: { conditions: [], join: "and" },
  rowHeight: "short",
  sorts: [],
});

/** What sanitizing a view reads of an attribute (the attribute DTO and the service's row fit). */
export type ViewAttribute = Pick<
  Attribute,
  "columnName" | "config" | "drift" | "id" | "pgType" | "storage" | "type"
>;

/**
 * A view's config as the object's attributes now stand: references to attributes it no longer
 * has dropped, filters that can no longer run dropped (on vanished columns, or with an operator
 * or value the attribute's current type doesn't take — its column type changed upstream), the
 * values of select options since removed dropped (`keptCondition`), and sorts on anything but
 * live columns dropped (overlay attributes are not sortable). What the service stores and reads
 * back, and what the grid queries with, so a view keeps loading whatever happened to its fields.
 * `filterVariantOf` is an attribute's filter variant; undefined for a type no longer known.
 */
export const sanitizeViewConfig = <T extends ViewAttribute>(
  config: ViewConfig,
  attributes: readonly T[],
  filterVariantOf: (attribute: T) => FilterVariant | undefined,
): ViewConfig => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const sortable = (attributeId: string) => {
    const attribute = byId.get(attributeId);
    return attribute !== undefined && isColumnAttribute(attribute);
  };
  const kept = (condition: FilterCondition): FilterCondition[] => {
    const attribute = byId.get(condition.attributeId);
    const variant = attribute ? filterVariantOf(attribute) : undefined;
    if (attribute === undefined || variant === undefined) {
      return [];
    }
    const filterable = attribute.storage === "overlay" || isColumnAttribute(attribute);
    const still = filterable ? keptCondition(attribute, variant, condition) : null;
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

export interface View {
  config: ViewConfig;
  id: string;
  name: string;
  objectId: string;
  position: number;
}

export const createViewInput = z.object({
  /** Missing parts start empty: every column, no filter, no sorts. */
  config: viewConfigSchema.optional(),
  name: z.string().trim().min(1).max(80),
  object: objectRefSchema,
});
export type CreateViewInput = z.infer<typeof createViewInput>;

/** A saved view of an object: the object, and the view's id or its name there. */
export const viewRefInput = z.object({
  object: objectRefSchema,
  view: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The view's name (or its id, when two of the object's views share a name)"),
});
export type ViewRefInput = z.infer<typeof viewRefInput>;

export const updateViewInput = viewRefInput.extend({
  config: viewConfigPatchSchema
    .optional()
    .describe("Only the parts to change; the rest of the stored config is kept"),
  name: z.string().trim().min(1).max(80).optional().describe("A new name for the view"),
});
export type UpdateViewInput = z.infer<typeof updateViewInput>;
