import { isSqlCondition } from "../filter/sql-condition.ts";
import type { ViewCommonConfig } from "./view-schema.ts";

/** Columns, filter and sorts by field slug, as a person or agent writes them back. */
export const viewConfigWithSlugs = (
  { columns, filter, rowHeight, sorts }: ViewCommonConfig,
  slugs: ReadonlyMap<string, string>,
) => {
  const slug = (fieldId: string) => slugs.get(fieldId) ?? fieldId;

  return {
    columns: columns.map((column) => ({ ...column, field: slug(column.field) })),
    filter: {
      conditions: filter.conditions.map((condition) =>
        isSqlCondition(condition)
          ? condition
          : { field: slug(condition.field), operator: condition.operator, value: condition.value },
      ),
      join: filter.join,
    },
    rowHeight,
    sorts: sorts.map((sort) => ({ direction: sort.direction, field: slug(sort.field) })),
  };
};
