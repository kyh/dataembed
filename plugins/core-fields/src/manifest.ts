/**
 * The core field types, declared as data: one literal array, so every id stays its own literal
 * (`LocalIdsOf` is exactly `CoreAttributeType`, which `app.type-test.ts` holds both ways). A core
 * plugin's type ids are bare (`text`), and they are stored in `attribute.type`, so they never
 * change. The order is the field picker's.
 */
import type { CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { FieldTypeContribution } from "@repo/plugin-sdk/contributions/field-types";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";

type CoreFieldType = FieldTypeContribution & { id: CoreAttributeType };

export const manifest = definePluginManifest({
  category: "data",
  contributes: {
    fieldTypes: [
      {
        description: "A short line of text.",
        filterVariant: "text",
        icon: "type",
        id: "text",
        label: "Text",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "Paragraphs of text.",
        filterVariant: "text",
        icon: "align-left",
        id: "long_text",
        label: "Long text",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "A number.",
        filterVariant: "number",
        icon: "hash",
        id: "number",
        label: "Number",
        storage: { column: "numeric" },
      } satisfies CoreFieldType,
      {
        description: "An amount of money in one currency.",
        filterVariant: "number",
        icon: "circle-dollar-sign",
        id: "currency",
        label: "Currency",
        storage: { column: "numeric" },
      } satisfies CoreFieldType,
      {
        description: "A score from 1 to a maximum (5 by default).",
        filterVariant: "number",
        icon: "star",
        id: "rating",
        label: "Rating",
        storage: { column: "smallint" },
      } satisfies CoreFieldType,
      {
        description: "Yes or no.",
        filterVariant: "boolean",
        icon: "square-check",
        id: "checkbox",
        label: "Checkbox",
        storage: { column: "boolean" },
      } satisfies CoreFieldType,
      {
        description: "A calendar day.",
        filterVariant: "date",
        icon: "calendar",
        id: "date",
        label: "Date",
        storage: { column: "date" },
      } satisfies CoreFieldType,
      {
        description: "A date and time.",
        filterVariant: "date",
        icon: "calendar-clock",
        id: "timestamp",
        label: "Timestamp",
        storage: { column: "timestamptz" },
      } satisfies CoreFieldType,
      {
        description: "One option from a list.",
        filterVariant: "select",
        icon: "circle-chevron-down",
        id: "select",
        label: "Select",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "Any number of options from a list.",
        filterVariant: "multiSelect",
        icon: "list-checks",
        id: "multi_select",
        label: "Multi-select",
        storage: { column: "text[]" },
      } satisfies CoreFieldType,
      {
        description: "An email address.",
        filterVariant: "text",
        icon: "mail",
        id: "email",
        label: "Email",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "A phone number.",
        filterVariant: "text",
        icon: "phone",
        id: "phone",
        label: "Phone",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "A link or domain.",
        filterVariant: "text",
        icon: "link",
        id: "url",
        label: "URL",
        storage: { column: "text" },
      } satisfies CoreFieldType,
      {
        description: "A link to a record of another object.",
        filterVariant: "none",
        icon: "arrow-up-right",
        id: "record_reference",
        label: "Reference",
        sortable: false,
        // A reference is its column and the column's foreign key: never stored in dataembed.
        storage: { column: "uuid", only: true },
      } satisfies CoreFieldType,
      {
        description: "Structured JSON.",
        filterVariant: "none",
        icon: "braces",
        id: "json",
        label: "JSON",
        // Imported from databases (jsonb columns); nobody adds one by hand.
        offered: false,
        sortable: false,
        storage: { column: "jsonb" },
      } satisfies CoreFieldType,
    ],
  },
  description:
    "The kinds of field every object's records hold: text, numbers, dates, selects, references and more.",
  icon: "shapes",
  id: "core-fields",
  name: "Field types",
  tier: "core",
});
