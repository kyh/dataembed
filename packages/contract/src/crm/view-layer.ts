/**
 * A view as layer fields (`../layer/layer-schema`) and back. Each part of a view is a path: its
 * `type`, `columnOrder` with a `column:<attributeId>` per column, `filter`, `sorts`, `rowHeight`
 * and `options:<viewType>` (a type's options whole, as a board's are coupled). A view's name and
 * place among its object's views aren't layered.
 */
import { z } from "zod";

import type { LayerValues } from "../layer/layer-schema";
import { keyedPath, keyOf } from "../layer/layers";
import { typeIdSchema } from "../plugin/type-id";
import { filterGroupSchema, sortListSchema } from "./filter-schema";
import { attributeRefSchema } from "./ref-schema";
import type { JsonObject, JsonValue } from "./value-schema";
import { isJsonObject } from "./value-schema";
import type { ViewColumn, ViewConfig } from "./view-schema";
import {
  emptyViewConfig,
  rowHeightSchema,
  TABLE_VIEW_TYPE,
  viewConfigSchema,
  viewSharedConfigSchema,
} from "./view-schema";

/** A view's parts to write as fields; the parts left out aren't touched. */
export interface ViewLayerInput {
  config?: Partial<ViewConfig>;
  type?: string;
}

/** A view's type and config, as its fields resolve. */
export interface LayeredView {
  config: ViewConfig;
  type: string;
}

export const columnPath = (attributeId: string) => keyedPath("column", attributeId);
export const optionsPath = (viewType: string) => keyedPath("options", viewType);

const columnsSchema = viewSharedConfigSchema.shape.columns;
const columnSchema = columnsSchema.unwrap().element;
const columnOrderSchema = z.array(attributeRefSchema);

/** A column's `column:` field: its props without its id. */
export const columnValueOf = ({ hidden, pinned, width }: ViewColumn): JsonObject => ({
  hidden,
  ...(pinned !== undefined && { pinned }),
  ...(width !== undefined && { width }),
});

/** Visible, unpinned, at its natural width: a column at the default shows as one not listed. */
const isDefaultColumn = ({ hidden, pinned, width }: ViewColumn) =>
  !hidden && pinned === undefined && width === undefined;

/** The fields of the parts `view` names, every value as given (none dropped as a default). */
export const viewFieldsOf = ({ config = {}, type }: ViewLayerInput): LayerValues => {
  const { columns, filter, options, rowHeight, sorts } = config;
  const fields: [string, JsonValue][] = [];
  if (type !== undefined) {
    fields.push(["type", type]);
  }
  if (columns !== undefined) {
    fields.push(["columnOrder", columns.map((column) => column.attributeId)]);
    for (const column of columns) {
      fields.push([columnPath(column.attributeId), columnValueOf(column)]);
    }
  }
  if (filter !== undefined) {
    fields.push(["filter", filter]);
  }
  if (sorts !== undefined) {
    fields.push(["sorts", sorts]);
  }
  if (rowHeight !== undefined) {
    fields.push(["rowHeight", rowHeight]);
  }
  for (const [viewType, typeOptions] of Object.entries(options ?? {})) {
    fields.push([optionsPath(viewType), typeOptions]);
  }
  return Object.fromEntries(fields);
};

const parsedOr = <T>(schema: z.ZodType<T>, value: JsonValue | undefined, fallback: T): T => {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
};

/** The fields kept under `name`, by key. */
const keyedUnder = (fields: Readonly<LayerValues>, name: string) =>
  new Map(
    Object.entries(fields).flatMap(([path, value]): [string, JsonValue][] => {
      const key = keyOf(path, name);
      return key === null ? [] : [[key, value]];
    }),
  );

/**
 * Listed columns in `columnOrder`, then those with a `column:` field it doesn't list (one person's
 * width over everyone's order), by id; one of those at the default reads as not listed.
 */
const columnsOf = (fields: Readonly<LayerValues>): ViewColumn[] => {
  const byId = keyedUnder(fields, "column");
  const order = parsedOr(columnOrderSchema, fields.columnOrder, []);
  const listed = new Set(order);
  const columnOf = (attributeId: string): ViewColumn => {
    const stored = byId.get(attributeId);
    const props = stored !== undefined && isJsonObject(stored) ? stored : {};
    return parsedOr(columnSchema, { ...props, attributeId }, { attributeId, hidden: false });
  };
  const unlisted = [...byId.keys()]
    .filter((attributeId) => !listed.has(attributeId))
    .toSorted()
    .map(columnOf)
    .filter((column) => !isDefaultColumn(column));
  return parsedOr(columnsSchema, [...[...listed].map(columnOf), ...unlisted], []);
};

const optionsOf = (fields: Readonly<LayerValues>): ViewConfig["options"] => {
  const byType = [...keyedUnder(fields, "options")].filter(
    ([viewType]) => typeIdSchema.safeParse(viewType).success,
  );
  return parsedOr(viewConfigSchema.shape.options, Object.fromEntries(byType), {});
};

/**
 * A view from its resolved fields: a part no field sets is the empty view's (the table, no filter,
 * no sorts), and so is a part whose stored value no longer parses.
 */
export const viewOf = (fields: Readonly<LayerValues>): LayeredView => {
  const empty = emptyViewConfig();
  return {
    config: {
      columns: columnsOf(fields),
      filter: parsedOr(filterGroupSchema, fields.filter, empty.filter),
      options: optionsOf(fields),
      rowHeight: parsedOr(rowHeightSchema, fields.rowHeight, empty.rowHeight),
      sorts: parsedOr(sortListSchema, fields.sorts, empty.sorts),
    },
    type: parsedOr(typeIdSchema, fields.type, TABLE_VIEW_TYPE),
  };
};
