import { z } from "zod";

import type { LayerValues } from "../layer/layer-schema";
import { keyedPath, keyOf } from "../layer/layers";
import { typeIdSchema } from "../plugin/type-id";
import { filterGroupSchema, sortListSchema } from "../filter/filter-schema";
import { attributeRefSchema } from "../field/field-ref";
import type { JsonValue } from "../value/value-schema";
import { isJsonObject } from "../value/value-schema";
import type { ViewColumn, ViewConfig } from "./view-schema";
import {
  emptyViewConfig,
  rowHeightSchema,
  TABLE_VIEW_TYPE,
  viewConfigSchema,
  viewSharedConfigSchema,
} from "./view-schema";

export interface ViewLayerInput {
  config?: Partial<ViewConfig>;
  type?: string;
}

export interface LayeredView {
  config: ViewConfig;
  type: string;
}

export const columnPath = (attributeId: string) => keyedPath("column", attributeId);
export const optionsPath = (viewType: string) => keyedPath("options", viewType);

const columnsSchema = viewSharedConfigSchema.shape.columns;
const columnSchema = columnsSchema.unwrap().element;
const columnOrderSchema = z.array(attributeRefSchema);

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
    values.push(["columnOrder", columns.map((column) => column.attributeId)]);

    for (const column of columns) {
      values.push([columnPath(column.attributeId), columnValueOf(column)]);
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

  const columnOf = (attributeId: string) => {
    const stored = byId.get(attributeId);
    const props = stored !== undefined && isJsonObject(stored) ? stored : {};

    return parsedOr(columnSchema, { ...props, attributeId }, { attributeId, hidden: false });
  };

  const unlisted = [...byId.keys()]
    .filter((attributeId) => !listed.has(attributeId))
    .toSorted()
    .flatMap((attributeId) => {
      const column = columnOf(attributeId);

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
