import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import type {
  SanitizeViewContext,
  ViewConfig,
  ViewSharedConfig,
} from "@repo/contract/crm/view-schema";
import { sanitizeViewConfig, viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import { getActiveFilterGroup } from "@repo/datagrid/lib/filter-utils";
import { z } from "zod";

/** What a view type's options read of its declaration (the app registry's spec of the type). */
export type ViewTypeOf = SanitizeViewContext<Attribute>["viewTypeOf"];

/**
 * A draft as the object's attributes now stand, as the server reads a view: what names a field
 * since deleted, filters its current type doesn't take and the values of options since removed
 * are gone (`sanitizeViewConfig`, with the filter variant and sortability the server gives each
 * attribute, as the grid's menus offer them; a field it can't filter by keeps no filter, one it
 * can't sort by no sort), and each view type's
 * options lose their references to fields gone or retyped (`viewTypeOf`).
 */
export const sanitizeDraft = (
  draft: ViewConfig,
  attributes: readonly Attribute[],
  viewTypeOf: ViewTypeOf,
) =>
  sanitizeViewConfig(draft, attributes, {
    filterVariantOf: (attribute) => attribute.filterVariant ?? undefined,
    isSortable: (attribute) => attribute.sortable,
    viewTypeOf,
  });

/** What a view stores. Incomplete filter conditions stay in the draft only. */
export const savableConfig = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: getActiveFilterGroup(config.filter),
});

/** The parts every view type shares (what `views.update`'s `config` takes). */
export const sharedConfigOf = ({
  columns,
  filter,
  rowHeight,
  sorts,
}: ViewSharedConfig): ViewSharedConfig => ({ columns, filter, rowHeight, sorts });

const objectSchema = z.record(z.string(), jsonValueSchema);

/** A JSON value with every object's keys sorted, all the way down. */
const sortedKeys = (value: JsonValue): JsonValue => {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  const object = objectSchema.safeParse(value);
  return object.success
    ? Object.fromEntries(
        Object.entries(object.data)
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([key, nested]) => [key, sortedKeys(nested)]),
      )
    : value;
};

/** JSON with every object's keys sorted: Postgres jsonb hands objects back in its own key order. */
const canonical = (value: JsonValue | undefined) => JSON.stringify(sortedKeys(value ?? null));

/**
 * The shared parts as the server stores them, as JSON: parsing with the schema drops what isn't
 * saved and fixes the key order. A draft that doesn't parse can't be compared; it counts as
 * changed, for the server to judge.
 */
const storedShared = (config: ViewConfig) => {
  const parsed = viewSharedConfigSchema.safeParse(savableConfig(config));
  return parsed.success ? JSON.stringify(parsed.data) : null;
};

/** Whether saving `next` would change the shared parts the view stores (`saved`). */
export const changesSharedConfig = (saved: ViewConfig, next: ViewConfig) => {
  const json = storedShared(next);
  return json === null || json !== storedShared(saved);
};

/** Whether `next` holds other options for `type` than `saved` does (key order aside). */
export const changesOptions = (saved: ViewConfig, next: ViewConfig, type: string) =>
  canonical(saved.options[type] ?? {}) !== canonical(next.options[type] ?? {});
