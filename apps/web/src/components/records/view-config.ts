import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { viewConfigSchema } from "@repo/contract/crm/view-schema";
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

/**
 * The view as the server stores it, as JSON: parsing with the view schema drops what isn't saved
 * and fixes the key order (Postgres jsonb hands a saved config back with keys in its own order).
 * A draft that doesn't parse can't be compared; it counts as changed, for the server to judge.
 */
const storedJson = (config: ViewConfig) => {
  const parsed = viewConfigSchema.safeParse(savableConfig(config));
  return parsed.success ? JSON.stringify(parsed.data) : null;
};

/**
 * Whether saving `next` would change what the view stores (`saved`): the draft can differ from
 * it only in what is never saved — an unfinished filter row, the search text, key order.
 */
export const changesSavedView = (saved: ViewConfig, next: ViewConfig) => {
  const json = storedJson(next);
  return json === null || json !== storedJson(saved);
};
