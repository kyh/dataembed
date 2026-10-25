import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { getActiveFilterGroup } from "@repo/datagrid/lib/filter-utils";

/**
 * What a view stores. Incomplete filter conditions stay in the draft only, and search is never
 * saved: it is one viewer's lookup, not part of the shared view.
 */
export const savableConfig = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: getActiveFilterGroup(config.filter),
  search: "",
});

/** The config with every reference to a deleted field gone: its column, conditions and sorts. */
export const withoutAttribute = (config: ViewConfig, attributeId: string): ViewConfig => ({
  ...config,
  columns: config.columns.filter((column) => column.attributeId !== attributeId),
  filter: {
    ...config.filter,
    conditions: config.filter.conditions.filter(
      (condition) => condition.attributeId !== attributeId,
    ),
  },
  sorts: config.sorts.filter((sort) => sort.attributeId !== attributeId),
});
