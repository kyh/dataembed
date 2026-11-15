// Field types are a closed set, core's alone: the ids are stored in `attribute.type`, so they never
// change, and CORE_ATTRIBUTE_TYPES's order is the field picker's.
import type { CoreAttributeType, FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";
import type { IconName } from "@repo/contract/icon";

export interface FieldTypeDeclaration {
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  label: string;
  /** Offered when a person adds a field (default true; json is import-only). */
  offered?: boolean;
  /** Records sort by it while its column is live (default true). */
  sortable?: boolean;
  /** What a new field of the type is added as (`schema.change`). */
  storage: { column: DdlColumnType };
}

export const FIELD_TYPES = {
  checkbox: {
    description: "Yes or no.",
    filterVariant: "boolean",
    icon: "square-check",
    label: "Checkbox",
    storage: { column: "boolean" },
  },
  currency: {
    description: "An amount of money in one currency.",
    filterVariant: "number",
    icon: "circle-dollar-sign",
    label: "Currency",
    storage: { column: "numeric" },
  },
  date: {
    description: "A calendar day.",
    filterVariant: "date",
    icon: "calendar",
    label: "Date",
    storage: { column: "date" },
  },
  email: {
    description: "An email address.",
    filterVariant: "text",
    icon: "mail",
    label: "Email",
    storage: { column: "text" },
  },
  json: {
    description: "Structured JSON.",
    filterVariant: "none",
    icon: "braces",
    label: "JSON",
    // Imported from databases (jsonb columns); nobody adds one by hand.
    offered: false,
    sortable: false,
    storage: { column: "jsonb" },
  },
  long_text: {
    description: "Paragraphs of text.",
    filterVariant: "text",
    icon: "align-left",
    label: "Long text",
    storage: { column: "text" },
  },
  multi_select: {
    description: "Any number of options from a list.",
    filterVariant: "multiSelect",
    icon: "list-checks",
    label: "Multi-select",
    storage: { column: "text[]" },
  },
  number: {
    description: "A number.",
    filterVariant: "number",
    icon: "hash",
    label: "Number",
    storage: { column: "numeric" },
  },
  phone: {
    description: "A phone number.",
    filterVariant: "text",
    icon: "phone",
    label: "Phone",
    storage: { column: "text" },
  },
  rating: {
    description: "A score from 1 to a maximum (5 by default).",
    filterVariant: "number",
    icon: "star",
    label: "Rating",
    storage: { column: "smallint" },
  },
  record_reference: {
    description: "A link to a record of another object.",
    filterVariant: "none",
    icon: "arrow-up-right",
    label: "Reference",
    sortable: false,
    storage: { column: "uuid" },
  },
  select: {
    description: "One option from a list.",
    filterVariant: "select",
    icon: "circle-chevron-down",
    label: "Select",
    storage: { column: "text" },
  },
  text: {
    description: "A short line of text.",
    filterVariant: "text",
    icon: "type",
    label: "Text",
    storage: { column: "text" },
  },
  timestamp: {
    description: "A date and time.",
    filterVariant: "date",
    icon: "calendar-clock",
    label: "Timestamp",
    storage: { column: "timestamptz" },
  },
  url: {
    description: "A link or domain.",
    filterVariant: "text",
    icon: "link",
    label: "URL",
    storage: { column: "text" },
  },
} as const satisfies Record<CoreAttributeType, FieldTypeDeclaration>;
