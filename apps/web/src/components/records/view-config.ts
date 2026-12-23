import type { Field } from "@repo/contract/field/field-schema";
import { activeFilterGroup } from "@repo/contract/filter/filter-schema";
import { changedEntries } from "@repo/contract/layer/layers";
import { sameJson } from "@repo/contract/value/value-text";
import type {
  SanitizeViewContext,
  View,
  ViewCommonConfig,
  ViewConfig,
} from "@repo/contract/view/view-schema";
import {
  commonConfigOf,
  sanitizeViewConfig,
  viewCommonConfigSchema,
} from "@repo/contract/view/view-schema";

export type ViewTypeOf = SanitizeViewContext<Field>["viewTypeOf"];

/**
 * As the server reads a view: references to fields deleted or retyped, filters or sorts a field no
 * longer takes, and removed options' values drop out.
 */
export const sanitizeDraft = (
  draft: ViewConfig,
  fields: readonly Field[],
  viewTypeOf: ViewTypeOf,
) =>
  sanitizeViewConfig(draft, fields, {
    filterVariantOf: (field) => field.filterVariant ?? undefined,
    isSortable: (field) => field.sortable,
    viewTypeOf,
  });

/** What a view stores, as the server's views keep it: incomplete conditions stay in the draft. */
export const savableConfig = (config: ViewConfig) => ({
  ...config,
  filter: activeFilterGroup(config.filter),
});

/** What Duplicate starts from: the common parts a view would store. */
export const newViewConfigOf = (config: ViewConfig) => commonConfigOf(savableConfig(config));

type CommonPart = keyof ViewCommonConfig;

const storedPart = (config: ViewConfig, part: CommonPart) => {
  const parsed = viewCommonConfigSchema.shape[part].safeParse(savableConfig(config)[part]);

  return parsed.success ? JSON.stringify(parsed.data) : null;
};

export const commonConfigChanges = (saved: ViewConfig, next: ViewConfig) => {
  const changed = (part: CommonPart) => {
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

/**
 * A read of the object, its view given the config a save answered: the rest of that answer may be
 * older than the read. `undefined` when the read doesn't hold the view.
 */
export const withSavedConfig = <T extends { views: View[] }>(
  detail: T | undefined,
  saved: Pick<View, "config" | "id">,
) =>
  detail?.views.some((view) => view.id === saved.id) === true
    ? {
        ...detail,
        views: detail.views.map((view) =>
          view.id === saved.id ? { ...view, config: saved.config } : view,
        ),
      }
    : undefined;

export const changesOptions = (saved: ViewConfig, next: ViewConfig, type: string) =>
  !sameJson(saved.options[type] ?? {}, next.options[type] ?? {});

export const optionChanges = (saved: ViewConfig, next: ViewConfig, type: string) =>
  changedEntries(next.options[type] ?? {}, saved.options[type] ?? {});
