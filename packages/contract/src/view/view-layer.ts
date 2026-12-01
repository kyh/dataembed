import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import { filterGroupSchema, sortListSchema } from "../filter/filter-schema.ts";
import type { LayerValues } from "../layer/layer-schema.ts";
import { keyedPath, keyOf } from "../layer/layers.ts";
import { typeIdSchema } from "../plugin/type-id.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { isJsonObject } from "../value/value-schema.ts";
import type { ViewColumn, ViewConfig } from "./view-schema.ts";
import {
  emptyViewConfig,
  rowHeightSchema,
  TABLE_VIEW_TYPE,
  viewCommonConfigSchema,
  viewConfigSchema,
} from "./view-schema.ts";

export interface ViewLayerInput {
  config?: Partial<ViewConfig>;
  type?: string;
}

export interface LayeredView {
  config: ViewConfig;
  type: string;
}

export const columnPath = (fieldId: string) => keyedPath("column", fieldId);
export const optionsPath = (viewType: string) => keyedPath("options", viewType);

const columnsSchema = viewCommonConfigSchema.shape.columns;
const columnSchema = columnsSchema.unwrap().element;
const columnOrderSchema = z.array(fieldRefSchema);

export const columnValueOf = ({ hidden, pinned, width }: ViewColumn) => ({
  hidden,
  ...(pinned !== undefined && { pinned }),
  ...(width !== undefined && { width }),
});

const isDefaultColumn = ({ hidden, pinned, width }: ViewColumn) =>
  !hidden && pinned === undefined && width === undefined;

export const viewValuesOf = ({ config = {}, type }: ViewLayerInput) => {
  const { columns, filter, options, rowHeight, sorts } = config;
  const values: [string, JsonValue][] = [];

  if (type !== undefined) {
    values.push(["type", type]);
  }

  if (columns !== undefined) {
    values.push(["columnOrder", columns.map((column) => column.field)]);

    for (const column of columns) {
      values.push([columnPath(column.field), columnValueOf(column)]);
    }
  }

  if (filter !== undefined) {
    values.push(["filter", filter]);
  }

  if (sorts !== undefined) {
    values.push(["sorts", sorts]);
  }

  if (rowHeight !== undefined) {
    values.push(["rowHeight", rowHeight]);
  }

  for (const [viewType, typeOptions] of Object.entries(options ?? {})) {
    values.push([optionsPath(viewType), typeOptions]);
  }

  return Object.fromEntries(values);
};

const parsedOr = <T>(schema: z.ZodType<T>, value: JsonValue | undefined, fallback: T) => {
  const parsed = schema.safeParse(value);

  return parsed.success ? parsed.data : fallback;
};

const keyedUnder = (values: Readonly<LayerValues>, name: string) =>
  new Map(
    Object.entries(values).flatMap(([path, value]) => {
      const key = keyOf(path, name);

      return key === null ? [] : [[key, value]];
    }),
  );

const columnsOf = (values: Readonly<LayerValues>) => {
  const byId = keyedUnder(values, "column");
  const order = parsedOr(columnOrderSchema, values.columnOrder, []);
  const listed = new Set(order);

  const columnOf = (fieldId: string) => {
    const stored = byId.get(fieldId);
    const props = stored !== undefined && isJsonObject(stored) ? stored : {};

    return parsedOr(columnSchema, { ...props, field: fieldId }, { field: fieldId, hidden: false });
  };

  const unlisted = [...byId.keys()]
    .filter((fieldId) => !listed.has(fieldId))
    .toSorted()
    .flatMap((fieldId) => {
      const column = columnOf(fieldId);

      return isDefaultColumn(column) ? [] : [column];
    });

  return parsedOr(columnsSchema, [...[...listed].map(columnOf), ...unlisted], []);
};

const optionsOf = (values: Readonly<LayerValues>) => {
  const byType = [...keyedUnder(values, "options")].filter(
    ([viewType]) => typeIdSchema.safeParse(viewType).success,
  );

  return parsedOr(viewConfigSchema.shape.options, Object.fromEntries(byType), {});
};

/** A part no path sets, or whose stored value no longer parses, is the empty view's. */
export const viewOf = (values: Readonly<LayerValues>) => {
  const empty = emptyViewConfig();

  return {
    config: {
      columns: columnsOf(values),
      filter: parsedOr(filterGroupSchema, values.filter, empty.filter),
      options: optionsOf(values),
      rowHeight: parsedOr(rowHeightSchema, values.rowHeight, empty.rowHeight),
      sorts: parsedOr(sortListSchema, values.sorts, empty.sorts),
    },
    type: parsedOr(typeIdSchema, values.type, TABLE_VIEW_TYPE),
  };
};
