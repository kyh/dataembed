import { isSqlCondition } from "../filter/sql-condition.ts";
import type { ViewCommonConfig } from "./view-schema.ts";

/** The fields of other objects a filter's conditions reach through a reference. */
export const relatedFieldIds = ({ filter }: Pick<ViewCommonConfig, "filter">) =>
  filter.conditions.flatMap((condition) =>
    isSqlCondition(condition) || condition.related === undefined ? [] : [condition.related],
  );

/**
 * Columns, filter and sorts by field slug, as a person or agent writes them back. `slugs` names the
 * object's fields and those `relatedFieldIds` lists, which other objects hold.
 */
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
          : {
              ...condition,
              field: slug(condition.field),
              ...(condition.related !== undefined && { related: slug(condition.related) }),
            },
      ),
      join: filter.join,
    },
    rowHeight,
    sorts: sorts.map((sort) => ({ direction: sort.direction, field: slug(sort.field) })),
  };
};
