import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { ViewConfig } from "@repo/contract/crm/view-schema";
import { sanitizeViewConfig, viewConfigSchema } from "@repo/contract/crm/view-schema";
import { getActiveFilterGroup } from "@repo/datagrid/lib/filter-utils";
import { filterVariantOf } from "@/lib/attribute-types";

/**
 * A draft as the object's attributes now stand, as the server reads a view: what names a field
 * since deleted, filters its current type doesn't take and the values of options since removed
 * are gone (`sanitizeViewConfig`; plugin types filter as text, as the grid's menus offer them).
 */
export const sanitizeDraft = (draft: ViewConfig, attributes: readonly Attribute[]) =>
  sanitizeViewConfig(draft, attributes, filterVariantOf);

/** What a view stores. Incomplete filter conditions stay in the draft only. */
export const savableConfig = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: getActiveFilterGroup(config.filter),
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
 * it only in what is never saved — an unfinished filter row, key order.
 */
export const changesSavedView = (saved: ViewConfig, next: ViewConfig) => {
  const json = storedJson(next);
  return json === null || json !== storedJson(saved);
};
