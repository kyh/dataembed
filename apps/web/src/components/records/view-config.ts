import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type {
  SanitizeViewContext,
  ViewConfig,
  ViewSharedConfig,
} from "@repo/contract/crm/view-schema";
import { sanitizeViewConfig, viewSharedConfigSchema } from "@repo/contract/crm/view-schema";
import { activeFilterGroup } from "@repo/contract/crm/filter-schema";
import { canonicalJson } from "@repo/contract/layer/layers";

export type ViewTypeOf = SanitizeViewContext<Attribute>["viewTypeOf"];

/**
 * As the server reads a view: references to fields deleted or retyped, filters or sorts a field no
 * longer takes, and removed options' values drop out.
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

/** What a view stores, as the server's views keep it: incomplete conditions stay in the draft. */
export const savableConfig = (config: ViewConfig): ViewConfig => ({
  ...config,
  filter: activeFilterGroup(config.filter),
});

export const sharedConfigOf = ({
  columns,
  filter,
  rowHeight,
  sorts,
}: ViewSharedConfig): ViewSharedConfig => ({ columns, filter, rowHeight, sorts });

/** What New view and Duplicate start from: the shared parts a view would store. */
export const newViewConfigOf = (config: ViewConfig): ViewSharedConfig =>
  sharedConfigOf(savableConfig(config));

const canonical = (value: JsonValue | undefined) => canonicalJson(value ?? null);

type SharedPart = keyof ViewSharedConfig;

/** A part that doesn't parse can't be compared: it counts as changed, for the server to judge. */
const storedPart = (config: ViewConfig, part: SharedPart) => {
  const parsed = viewSharedConfigSchema.shape[part].safeParse(savableConfig(config)[part]);
  return parsed.success ? JSON.stringify(parsed.data) : null;
};

export const sharedConfigChanges = (
  saved: ViewConfig,
  next: ViewConfig,
): Partial<ViewSharedConfig> => {
  const changed = (part: SharedPart) => {
    const json = storedPart(next, part);
    return json === null || json !== storedPart(saved, part);
  };
  const { columns, filter, rowHeight, sorts } = savableConfig(next);
  return {
    ...(changed("columns") && { columns }),
    ...(changed("filter") && { filter }),
    ...(changed("rowHeight") && { rowHeight }),
    ...(changed("sorts") && { sorts }),
  };
};

export const changesOptions = (saved: ViewConfig, next: ViewConfig, type: string) =>
  canonical(saved.options[type] ?? {}) !== canonical(next.options[type] ?? {});

export const optionChanges = (saved: ViewConfig, next: ViewConfig, type: string): JsonObject => {
  const stored = saved.options[type] ?? {};
  return Object.fromEntries(
    Object.entries(next.options[type] ?? {}).filter(
      ([name, value]) => canonical(value) !== canonical(stored[name]),
    ),
  );
};
