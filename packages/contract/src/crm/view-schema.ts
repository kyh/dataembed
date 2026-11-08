/**
 * Saved views of an object's records. A view has a type (the table, or a plugin's, such as a
 * board) and a config: the parts every type shares (columns, filter, sorts, row height) and each
 * type's own options, kept by type so switching a view's type and back restores them. Its type
 * and config are layered (`./view-layer`): everyone's, then each person's own (Just me).
 */
import { z } from "zod";

import { layerPathSchema, MAX_LAYER_PATHS } from "../layer/layer-schema";
import { typeIdSchema } from "../plugin/type-id";
import type { AttributeRefField } from "./attribute-ref";
import { sanitizeAttributeRefs } from "./attribute-ref";
import type { Attribute, FilterVariant } from "./attribute-schema";
import { hasLiveColumn } from "./attribute-schema";
import { keptCondition } from "./filter-conditions";
import type { FilterCondition } from "./filter-schema";
import { filterGroupSchema, filterJoinSchema, sortListSchema } from "./filter-schema";
import { attributeRefSchema, objectRefSchema } from "./ref-schema";
import type { JsonObject } from "./value-schema";
import { jsonObjectSchema } from "./value-schema";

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

/** The table: what a view shows unless a plugin's view type says otherwise. */
export const TABLE_VIEW_TYPE = "table";
const viewTypeIdSchema = typeIdSchema.describe(
  "table, or a plugin's view type such as kanban/board",
);

/**
 * What every view type shares, persisted with attribute ids (a view's input may name attributes
 * by slug or label; the service stores their ids). Column order is array order; attributes not
 * listed render after the listed ones, visible. Unknown attribute ids are dropped on read.
 */
export const viewSharedConfigSchema = z.object({
  columns: viewColumnsSchema.default([]),
  filter: filterGroupSchema.default({ conditions: [], join: "and" }),
  rowHeight: rowHeightSchema.default("short"),
  sorts: sortListSchema.default([]),
});
export type ViewSharedConfig = z.infer<typeof viewSharedConfigSchema>;

/**
 * A view as stored, whole, as jsonb: the shared parts plus each type's own options
 * (`options[type]`), kept across type switches (no version: a missing one reads as the first).
 */
export const viewConfigSchema = viewSharedConfigSchema.extend({
  options: z
    .record(viewTypeIdSchema, jsonObjectSchema)
    .refine((options) => Object.keys(options).length <= 20, "At most 20 view types' options")
    .default({}),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;

/**
 * A change to a view's shared config: what it names replaces the stored part, and the rest stays
 * (`filter.join` alone keeps the conditions; columns, sorts and lists replace as a whole). No
 * part has a default, so a patch never resets what it leaves out. A type's options change on
 * their own (`updateViewInput.options`).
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
  options: {},
  rowHeight: "short",
  sorts: [],
});

/** What sanitizing a view reads of an attribute (the attribute DTO and the service's row fit). */
export type ViewAttribute = Pick<Attribute, "config" | "drift" | "id" | "label" | "slug" | "type">;

/** What sanitizing reads of a view type (the registries derive it from its declaration). */
export interface ViewTypeSpec {
  /** Its options that name attributes (`attributeRef`). */
  attributeRefs: ReadonlyMap<string, AttributeRefField>;
}

export interface SanitizeViewContext<T extends ViewAttribute> {
  /** An attribute's filter variant; undefined for a type no longer known. */
  filterVariantOf: (attribute: T) => FilterVariant | undefined;
  /** Whether records sort by an attribute: json and references don't, nor a type no longer known. */
  isSortable: (attribute: T) => boolean;
  /** Undefined: a type this build lacks; its options are kept as stored. */
  viewTypeOf: (type: string) => ViewTypeSpec | undefined;
}

/**
 * A view's config as the object's attributes now stand: references to attributes it no longer
 * has dropped, filters that can no longer run dropped (on vanished columns, or with an operator
 * or value the attribute's current type doesn't take — its column type changed upstream), the
 * values of select options since removed dropped (`keptCondition`), and sorts on anything but
 * live columns of a type that sorts dropped (`isSortable`). Each known type's options lose
 * their references to attributes gone or no longer of a type they take
 * (`sanitizeAttributeRefs`); a type this build doesn't know keeps its options as stored. What the
 * service stores and reads back, and what the grid queries with, so a view keeps loading
 * whatever happened to its fields.
 */
export const sanitizeViewConfig = <T extends ViewAttribute>(
  config: ViewConfig,
  attributes: readonly T[],
  { filterVariantOf, isSortable, viewTypeOf }: SanitizeViewContext<T>,
): ViewConfig => {
  const byId = new Map(attributes.map((attribute) => [attribute.id, attribute]));
  const sortable = (attributeId: string) => {
    const attribute = byId.get(attributeId);
    return attribute !== undefined && hasLiveColumn(attribute) && isSortable(attribute);
  };
  const kept = (condition: FilterCondition): FilterCondition[] => {
    const attribute = byId.get(condition.attributeId);
    const variant = attribute ? filterVariantOf(attribute) : undefined;
    if (attribute === undefined || variant === undefined) {
      return [];
    }
    const still = hasLiveColumn(attribute) ? keptCondition(attribute, variant, condition) : null;
    return still ? [still] : [];
  };
  const options = (type: string, stored: JsonObject): JsonObject => {
    const spec = viewTypeOf(type);
    return spec ? sanitizeAttributeRefs(stored, spec.attributeRefs, attributes) : stored;
  };
  return {
    columns: config.columns.filter((column) => byId.has(column.attributeId)),
    filter: {
      conditions: config.filter.conditions.flatMap(kept),
      join: config.filter.join,
    },
    options: Object.fromEntries(
      Object.entries(config.options).map(([type, stored]) => [type, options(type, stored)]),
    ),
    rowHeight: config.rowHeight,
    sorts: config.sorts.filter((sort) => sortable(sort.attributeId)),
  };
};

/** Whether this build can show a view's type here now: else the view shows as the table. */
export const viewTypeStateSchema = z.enum(["available", "plugin_off", "unknown"]);
export type ViewTypeState = z.infer<typeof viewTypeStateSchema>;

export const viewSchema = z.object({
  /** As it resolves for the viewer: everyone's, then their own changes. */
  config: viewConfigSchema,
  id: z.string(),
  /**
   * The parts that are the viewer's own (Just me) rather than everyone's, as layer paths:
   * `type`, `columnOrder`, `column:<attributeId>`, `filter`, `sorts`, `rowHeight`,
   * `options:<viewType>`.
   */
  mine: z.array(z.string()),
  name: z.string(),
  objectId: z.string(),
  position: z.number(),
  /** "table", or a plugin's view type ("kanban/board"), as it resolves for the viewer. */
  type: z.string(),
  /** `plugin_off`: its plugin is off in this workspace; `unknown`: no bundled plugin declares it. */
  typeState: viewTypeStateSchema,
});
export type View = z.infer<typeof viewSchema>;

export const createViewInput = z.object({
  config: viewSharedConfigSchema
    .optional()
    .describe(
      "Columns, filter, sorts and row height, attributes by slug; missing parts start empty",
    ),
  name: z.string().trim().min(1).max(80),
  object: objectRefSchema,
  options: jsonObjectSchema
    .optional()
    .describe(
      "The view type's own options (workspace_describe lists each type's), e.g. a board's { groupBy: \"stage\" }",
    ),
  type: viewTypeIdSchema
    .default(TABLE_VIEW_TYPE)
    .describe(
      "table, or a plugin's view type such as kanban/board (workspace_describe lists them)",
    ),
});
export type CreateViewInput = z.infer<typeof createViewInput>;

/** A saved view of an object, by its id or its name there. */
const viewRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("The view's name (or its id, when two of the object's views share a name)");

/** A saved view of an object: the object, and the view's id or its name there. */
export const viewRefInput = z.object({
  object: objectRefSchema,
  view: viewRefSchema,
});
export type ViewRefInput = z.infer<typeof viewRefInput>;

/** Parts of a view by their layer paths, or all of them (`true`). */
const viewPathsSchema = z.union([
  z.literal(true),
  z
    .array(
      layerPathSchema.describe(
        "type, columnOrder, column:<attribute>, filter, sorts, rowHeight or options:<viewType>",
      ),
    )
    .min(1)
    .max(MAX_LAYER_PATHS),
]);

/** A change to a view's type and config: each part named replaces it; the others stay. */
const viewChangeInput = viewRefInput.extend({
  config: viewConfigPatchSchema
    .optional()
    .describe("Only the shared parts to change; the rest is kept"),
  options: jsonObjectSchema
    .optional()
    .describe("Merged into the options of the view's type (the new type when `type` is given)"),
  type: viewTypeIdSchema
    .optional()
    .describe(
      "Switches the view's type; each type keeps its options, so switching back restores them",
    ),
});

export const updateViewInput = viewChangeInput.extend({
  reset: viewPathsSchema
    .optional()
    .describe(
      "Your changes to put back to everyone's, by part (true: all of them); applied before the rest",
    ),
});
export type UpdateViewInput = z.infer<typeof updateViewInput>;

export const saveViewForEveryoneInput = viewChangeInput.extend({
  name: z.string().trim().min(1).max(80).optional().describe("A new name for the view"),
  promote: viewPathsSchema
    .optional()
    .describe(
      "Your own changes to the view that become everyone's, by part (true: all of them); applied first",
    ),
  reset: viewPathsSchema
    .optional()
    .describe(
      "Parts of everyone's view to put back to the defaults (true: all of them); applied before config, options and type",
    ),
});
export type SaveViewForEveryoneInput = z.infer<typeof saveViewForEveryoneInput>;

export const reorderViewsInput = z.object({
  object: objectRefSchema,
  views: z
    .array(viewRefSchema)
    .min(1)
    .max(500)
    .describe("Every view of the object, each once, in the new order (objects_get lists them)"),
});
export type ReorderViewsInput = z.infer<typeof reorderViewsInput>;
