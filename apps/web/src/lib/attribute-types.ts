/**
 * Client-side knowledge of attribute types: labels and icons for the core types (the server's
 * registry in `@repo/service/crm/field-types` holds the same list), and how each attribute maps
 * onto the grid — cell variant, filter variant, sortability and editability.
 */
import type {
  Attribute,
  CoreAttributeType,
  FilterVariant,
  SelectOption,
} from "@repo/contract/crm/attribute-schema";
import { CORE_FILTER_VARIANT, isCoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { CellOpts, CellSelectOption } from "@repo/datagrid/lib/data-grid-types";

export interface CoreTypeInfo {
  description: string;
  /** Lucide icon name, rendered with `AppIcon`. */
  icon: string;
  label: string;
}

export const CORE_TYPE_INFO: Record<CoreAttributeType, CoreTypeInfo> = {
  checkbox: { description: "Yes or no.", icon: "square-check", label: "Checkbox" },
  currency: {
    description: "An amount of money in one currency.",
    icon: "circle-dollar-sign",
    label: "Currency",
  },
  date: { description: "A calendar day.", icon: "calendar", label: "Date" },
  email: { description: "An email address.", icon: "mail", label: "Email" },
  json: { description: "Structured JSON.", icon: "braces", label: "JSON" },
  long_text: { description: "Paragraphs of text.", icon: "align-left", label: "Long text" },
  multi_select: {
    description: "Any number of options from a list.",
    icon: "list-checks",
    label: "Multi-select",
  },
  number: { description: "A number.", icon: "hash", label: "Number" },
  phone: { description: "A phone number.", icon: "phone", label: "Phone" },
  rating: { description: "A score from 1 to a maximum.", icon: "star", label: "Rating" },
  record_reference: {
    description: "A link to a record of another object.",
    icon: "arrow-up-right",
    label: "Reference",
  },
  select: { description: "One option from a list.", icon: "circle-chevron-down", label: "Select" },
  text: { description: "A short line of text.", icon: "type", label: "Text" },
  timestamp: { description: "A date and time.", icon: "calendar-clock", label: "Timestamp" },
  url: { description: "A link or domain.", icon: "link", label: "URL" },
};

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
  isCoreAttributeType(type) ? CORE_TYPE_INFO[type].label : (plugin?.label ?? type);

export const typeIconOf = (type: string, plugin: PluginTypeInfo | null = null): string =>
  isCoreAttributeType(type) ? CORE_TYPE_INFO[type].icon : (plugin?.icon ?? "sparkles");

export const selectOptionsOf = (attribute: Attribute): CellSelectOption[] =>
  (attribute.config.options ?? []).map((option: SelectOption) => ({
    color: option.color,
    label: option.label,
    value: option.value,
  }));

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
      return {
        formatOptions: { currency: attribute.config.currency ?? "USD", style: "currency" },
        variant: "number",
      };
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

/** Filter variant for an attribute. Plugin types filter as text (their values are strings). */
export const filterVariantOf = (attribute: Attribute): FilterVariant =>
  isCoreAttributeType(attribute.type) ? CORE_FILTER_VARIANT[attribute.type] : "text";

/** Overlay attributes, references and JSON can't be sorted by the server. */
export const isSortable = (attribute: Attribute): boolean =>
  attribute.storage === "column" &&
  attribute.type !== "json" &&
  attribute.type !== "record_reference";

/** Attributes the grid and record page show (hidden attributes stay in the schema only). */
export const isVisibleAttribute = (attribute: Attribute): boolean => !attribute.isHidden;

/**
 * Whether a person can write this attribute's values. Overlay values live in our database, so
 * they stay writable on read-only sources; column values follow the object's `canUpdate`.
 */
export const canEditAttribute = (attribute: Attribute, object: CrmObject): boolean => {
  if (object.primaryKey === null) {
    return false;
  }
  if (attribute.isSystem || attribute.isReadOnly || attribute.isPrimaryKey) {
    return false;
  }
  if (attribute.drift === "missing" || attribute.type === "json") {
    return false;
  }
  return attribute.storage === "overlay" || object.canUpdate;
};

/** Record ids starting with `~` are display-only ids of keyless tables. */
export const isAddressableRecordId = (recordId: string): boolean => !recordId.startsWith("~");

export const recordHref = (objectSlug: string, recordId: string): string =>
  `/objects/${objectSlug}/${encodeURIComponent(recordId)}`;
