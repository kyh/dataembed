/**
 * Client-side knowledge of attribute types: their labels and icons (`CORE_TYPE_META` for core
 * types), and the grid cell each attribute renders in. What an attribute's values allow —
 * writing, sorting, filtering — the server says on the attribute itself (`writable`, `sortable`,
 * `filterVariant`).
 */
import type { Attribute, CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { CORE_TYPE_META, isCoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { CellOpts, CellSelectOption } from "@repo/datagrid/lib/data-grid-types";

/** Core types offered when adding a field, in menu order (JSON is import-only). */
export const CREATABLE_CORE_TYPES: readonly CoreAttributeType[] = [
  "text",
  "long_text",
  "number",
  "currency",
  "rating",
  "checkbox",
  "date",
  "timestamp",
  "select",
  "multi_select",
  "email",
  "phone",
  "url",
  "record_reference",
];

/** Plugin type metadata as `plugins.list` describes it (label, icon); null when unknown. */
export interface PluginTypeInfo {
  icon: string;
  label: string;
}

export const typeLabelOf = (type: string, plugin: PluginTypeInfo | null = null): string =>
  isCoreAttributeType(type) ? CORE_TYPE_META[type].label : (plugin?.label ?? type);

export const typeIconOf = (type: string, plugin: PluginTypeInfo | null = null): string =>
  isCoreAttributeType(type) ? CORE_TYPE_META[type].icon : (plugin?.icon ?? "sparkles");

export const selectOptionsOf = (attribute: Attribute): CellSelectOption[] =>
  attribute.config.options ?? [];

/** How an attribute's numbers read: money in its currency; undefined for plain numbers. */
export const numberFormatOf = (attribute: Attribute): Intl.NumberFormatOptions | undefined =>
  attribute.type === "currency"
    ? { currency: attribute.config.currency ?? "USD", style: "currency" }
    : undefined;

/**
 * The grid's built-in cell for a core type; null means a custom cell renders it (references,
 * plugin types).
 */
export const cellOptsOf = (attribute: Attribute): CellOpts | null => {
  if (!isCoreAttributeType(attribute.type)) {
    return null;
  }
  switch (attribute.type) {
    case "text":
    case "email":
    case "phone": {
      return { variant: "short-text" };
    }
    case "long_text":
    case "json": {
      return { variant: "long-text" };
    }
    case "number": {
      return { variant: "number" };
    }
    case "currency": {
      return { formatOptions: numberFormatOf(attribute), variant: "number" };
    }
    case "rating": {
      return { max: attribute.config.max ?? 5, min: 1, step: 1, variant: "number" };
    }
    case "checkbox": {
      return { variant: "checkbox" };
    }
    case "date": {
      return { variant: "date" };
    }
    case "timestamp": {
      // An instant: the cell shows and edits it in the viewer's zone, keeping the time of day.
      return { variant: "date", withTime: true };
    }
    case "select": {
      return { options: selectOptionsOf(attribute), variant: "select" };
    }
    case "multi_select": {
      return { options: selectOptionsOf(attribute), variant: "multi-select" };
    }
    case "url": {
      return { variant: "url" };
    }
    case "record_reference": {
      return null;
    }
    default: {
      return null;
    }
  }
};

/** Attributes the grid and record page show (hidden attributes stay in the schema only). */
export const isVisibleAttribute = (attribute: Attribute): boolean => !attribute.isHidden;

/** Record ids starting with `~` are display-only ids of keyless tables. */
export const isAddressableRecordId = (recordId: string): boolean => !recordId.startsWith("~");
