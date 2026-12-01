import { z } from "zod";

import type { FieldRefOption } from "../field/field-ref.ts";
import { fieldIdSchema, fieldRefSchema, sanitizeFieldRefs } from "../field/field-ref.ts";
import type { Field, FilterVariant } from "../field/field-schema.ts";
import { hasLiveColumn } from "../field/field-schema.ts";
import { keptCondition } from "../filter/filter-conditions.ts";
import type { FilterEntry, FilterGroup } from "../filter/filter-schema.ts";
import {
  filterGroupOf,
  filterGroupSchema,
  filterJoinSchema,
  sortListOf,
  sortListSchema,
} from "../filter/filter-schema.ts";
import { isSqlCondition } from "../filter/sql-condition.ts";
import { layerPathSchema, MAX_LAYER_PATHS } from "../layer/layer-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { typeIdSchema } from "../plugin/type-id.ts";
import type { JsonObject } from "../value/value-schema.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";

/** A saved column width's bounds, in px: a grid clamps a resize to them before it saves. */
export const MIN_VIEW_COLUMN_WIDTH = 40;
export const MAX_VIEW_COLUMN_WIDTH = 1200;

const viewColumnSchema = z.object({
  field: fieldRefSchema,
  hidden: z.boolean().default(false).describe("true hides the column"),
  pinned: z
    .enum(["left", "right"])
    .optional()
    .describe("Keeps the column at the left or right edge while scrolling; omit for none"),
  width: z
    .number()
    .int()
    .min(MIN_VIEW_COLUMN_WIDTH)
    .max(MAX_VIEW_COLUMN_WIDTH)
    .optional()
    .describe("Width in pixels; omit for the default"),
});

export type ViewColumn = z.infer<typeof viewColumnSchema>;

export const rowHeightSchema = z
  .enum(["short", "medium", "tall", "extra-tall"])
  .describe("How tall each row is (a new view's: short)");

export type RowHeight = z.infer<typeof rowHeightSchema>;

const COLUMNS_HELP = "Columns in order, each field once; a field not listed shows after them";

const viewColumnsOf = (field: z.ZodString) =>
  z
    .array(viewColumnSchema.extend({ field }))
    .max(500)
    .refine(
      (columns) => new Set(columns.map((column) => column.field)).size === columns.length,
      "Each field can appear in a view once",
    )
    .describe(COLUMNS_HELP);

const FILTER_HELP = "Which records the view shows";

const SORTS_HELP = "How the view orders its records, the first sort deciding first";

export const TABLE_VIEW_TYPE = "table";

const viewTypeIdSchema = typeIdSchema.describe(
  "table, or a plugin's view type such as kanban/board",
);

const viewCommonConfigOf = (field: z.ZodString) =>
  z.object({
    columns: viewColumnsOf(field).default([]),
    filter: filterGroupOf(field)
      .default(
        () =>
          ({
            conditions: [],
            join: "and",
          }) satisfies FilterGroup,
      )
      .describe(FILTER_HELP),
    rowHeight: rowHeightSchema.default("short"),
    sorts: sortListOf(field).default([]).describe(SORTS_HELP),
  });

/** Stored with field ids; fields `columns` doesn't list render after it, visible. */
export const viewCommonConfigSchema = viewCommonConfigOf(fieldIdSchema);

export type ViewCommonConfig = z.infer<typeof viewCommonConfigSchema>;

/** A view's config without its view types' options. */
export const commonConfigOf = ({ columns, filter, rowHeight, sorts }: ViewCommonConfig) => ({
  columns,
  filter,
  rowHeight,
  sorts,
});

export const viewConfigSchema = viewCommonConfigSchema.extend({
  options: z
    .record(viewTypeIdSchema, jsonObjectSchema)
    .refine((options) => Object.keys(options).length <= 20, "At most 20 view types' options")
    .default({}),
});

export type ViewConfig = z.infer<typeof viewConfigSchema>;

/**
 * No part has a default, so a patch never resets what it leaves out: `filter.join` alone keeps
 * the conditions.
 */
export const viewConfigPatchSchema = z.object({
  columns: viewColumnsOf(fieldRefSchema)
    .optional()
    .describe(`${COLUMNS_HELP}. Replaces the whole list`),
  filter: z
    .object({
      conditions: filterGroupSchema.shape.conditions.optional(),
      join: filterJoinSchema.optional(),
    })
    .optional()
    .describe(`${FILTER_HELP}: conditions given replace the current ones; join alone keeps them`),
  rowHeight: rowHeightSchema.optional(),
  sorts: sortListSchema.optional().describe(`${SORTS_HELP}. Replaces the current sorts`),
});

export const emptyViewConfig = () => viewConfigSchema.parse({});

export type ViewField = Pick<Field, "config" | "id" | "label" | "missing" | "slug" | "type">;

export interface ViewTypeSpec {
  fieldRefs: ReadonlyMap<string, FieldRefOption>;
}

export interface SanitizeViewContext<T extends ViewField> {
  filterVariantOf: (field: T) => FilterVariant | undefined;
  isSortable: (field: T) => boolean;
  /** Undefined: a type this build lacks; its options are kept as stored. */
  viewTypeOf: (type: string) => ViewTypeSpec | undefined;
}

const keptList = <T>(previous: T[], next: T[]) =>
  next.length === previous.length && next.every((item, index) => item === previous[index])
    ? previous
    : next;

/**
 * Drops what the fields no longer support (a column gone, its type changed upstream), so a
 * view keeps loading whatever happened to its fields. A part it drops nothing from is returned
 * as given, so what is keyed on it holds while another part changes (a column resized at
 * pointer-move rate).
 */
export const sanitizeViewConfig = <T extends ViewField>(
  config: ViewConfig,
  fields: readonly T[],
  { filterVariantOf, isSortable, viewTypeOf }: SanitizeViewContext<T>,
) => {
  const byId = new Map(fields.map((field) => [field.id, field]));

  const sortable = (fieldId: string) => {
    const field = byId.get(fieldId);

    return field !== undefined && hasLiveColumn(field) && isSortable(field);
  };

  const kept = (condition: FilterEntry) => {
    if (isSqlCondition(condition)) {
      return [condition];
    }

    const field = byId.get(condition.field);
    const variant = field ? filterVariantOf(field) : undefined;

    if (field === undefined || variant === undefined) {
      return [];
    }

    const still = hasLiveColumn(field) ? keptCondition(field, variant, condition) : null;

    return still ? [still] : [];
  };

  const options = (type: string, stored: JsonObject) => {
    const spec = viewTypeOf(type);

    return spec ? sanitizeFieldRefs(stored, spec.fieldRefs, fields) : stored;
  };

  const conditions = keptList(
    config.filter.conditions,
    config.filter.conditions.flatMap<FilterEntry>(kept),
  );

  const typeOptions = Object.entries(config.options).map<[string, JsonObject]>(([type, stored]) => [
    type,
    options(type, stored),
  ]);

  return {
    columns: keptList(
      config.columns,
      config.columns.filter((column) => byId.has(column.field)),
    ),
    filter:
      conditions === config.filter.conditions
        ? config.filter
        : { conditions, join: config.filter.join },
    options: typeOptions.every(([type, sanitized]) => sanitized === config.options[type])
      ? config.options
      : Object.fromEntries(typeOptions),
    rowHeight: config.rowHeight,
    sorts: keptList(
      config.sorts,
      config.sorts.filter((sort) => sortable(sort.field)),
    ),
  };
};

/** Anything but `available` shows the view as the table. */
export const viewTypeStateSchema = z.enum(["available", "plugin_off", "unknown"]);

export type ViewTypeState = z.infer<typeof viewTypeStateSchema>;

export const viewSchema = z.object({
  config: viewConfigSchema,
  id: z.string(),
  /** Layer paths of the viewer's own parts: `type`, `column:<fieldId>`, `options:<viewType>`… */
  mine: z.array(z.string()),
  name: z.string(),
  objectId: z.string(),
  position: z.number(),
  type: z.string(),
  typeState: viewTypeStateSchema,
});

export type View = z.infer<typeof viewSchema>;

export const createViewInput = z.object({
  config: viewCommonConfigOf(fieldRefSchema)
    .optional()
    .describe("Columns, filter, sorts and row height, fields by slug; missing parts start empty"),
  name: z.string().trim().min(1).max(80).describe("The view's name"),
  object: objectRefSchema,
  options: jsonObjectSchema
    .optional()
    .describe(
      "The view type's own options (workspaces_describe lists each type's), e.g. a board's { groupBy: \"stage\" }",
    ),
  type: viewTypeIdSchema
    .default(TABLE_VIEW_TYPE)
    .describe(
      "table, or a plugin's view type such as kanban/board (workspaces_describe lists them)",
    ),
});

export type CreateViewInput = z.infer<typeof createViewInput>;

const viewRefSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .describe("The view's name (or its id, when two of the object's views share a name)");

export const viewRefInput = z.object({
  object: objectRefSchema,
  view: viewRefSchema,
});

export type ViewRefInput = z.infer<typeof viewRefInput>;

const viewPathsSchema = z.union([
  z.literal(true),
  z
    .array(
      layerPathSchema.describe(
        "type, columnOrder, column:<field>, filter, sorts, rowHeight or options:<viewType>",
      ),
    )
    .min(1)
    .max(MAX_LAYER_PATHS),
]);

const viewChangeInput = viewRefInput.extend({
  config: viewConfigPatchSchema
    .optional()
    .describe("Only the common parts to change; the rest is kept"),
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

export const MAX_FILTER_REQUEST_LENGTH = 500;

export const askFilterInput = viewRefInput.extend({
  request: z
    .string()
    .trim()
    .min(1, "Describe the records you want.")
    .max(MAX_FILTER_REQUEST_LENGTH)
    .describe("The records wanted, in words"),
});

export type AskFilterInput = z.infer<typeof askFilterInput>;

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
