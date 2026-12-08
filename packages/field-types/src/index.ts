import type { FieldType, FilterVariant } from "@repo/contract/field/field-schema";
import type { IconName } from "@repo/contract/icon";

export interface FieldTypeDeclaration {
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  label: string;
  /** Records sort by it while its column is live (default true). */
  sortable?: boolean;
}

export const FIELD_TYPES = {
  checkbox: {
    description: "Yes or no.",
    filterVariant: "boolean",
    icon: "square-check",
    label: "Checkbox",
  },
  currency: {
    description: "An amount of money in one currency.",
    filterVariant: "number",
    icon: "circle-dollar-sign",
    label: "Currency",
  },
  date: {
    description: "A calendar day.",
    filterVariant: "date",
    icon: "calendar",
    label: "Date",
  },
  email: {
    description: "An email address.",
    filterVariant: "text",
    icon: "mail",
    label: "Email",
  },
  json: {
    description: "Structured JSON.",
    filterVariant: "none",
    icon: "braces",
    label: "JSON",
    sortable: false,
  },
  long_text: {
    description: "Paragraphs of text.",
    filterVariant: "text",
    icon: "align-left",
    label: "Long text",
  },
  multi_select: {
    description: "Any number of options from a list.",
    filterVariant: "multiSelect",
    icon: "list-checks",
    label: "Multi-select",
  },
  number: {
    description: "A number.",
    filterVariant: "number",
    icon: "hash",
    label: "Number",
  },
  phone: {
    description: "A phone number.",
    filterVariant: "text",
    icon: "phone",
    label: "Phone",
  },
  rating: {
    description: "A score from 1 to a maximum (5 by default).",
    filterVariant: "number",
    icon: "star",
    label: "Rating",
  },
  record_reference: {
    description: "A link to a record of another object.",
    filterVariant: "none",
    icon: "arrow-up-right",
    label: "Reference",
    sortable: false,
  },
  select: {
    description: "One option from a list.",
    filterVariant: "select",
    icon: "circle-chevron-down",
    label: "Select",
  },
  text: {
    description: "A short line of text.",
    filterVariant: "text",
    icon: "type",
    label: "Text",
  },
  timestamp: {
    description: "A date and time.",
    filterVariant: "date",
    icon: "calendar-clock",
    label: "Timestamp",
  },
  url: {
    description: "A link or domain.",
    filterVariant: "text",
    icon: "link",
    label: "URL",
  },
} as const satisfies Record<FieldType, FieldTypeDeclaration>;
