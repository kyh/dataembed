import { z } from "zod";

import { objectRefSchema } from "./ref-schema";
import { jsonObjectSchema } from "./value-schema";

/**
 * Core attribute types. Plugins add their own as `<pluginId>/<type>` (e.g. `ai-enrich/ai`);
 * those are always overlay-stored.
 */
export const CORE_ATTRIBUTE_TYPES = [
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
  "json",
] as const;

export const coreAttributeTypeSchema = z.enum(CORE_ATTRIBUTE_TYPES);
export type CoreAttributeType = z.infer<typeof coreAttributeTypeSchema>;

/**
 * A plugin attribute type id: `<pluginId>/<type>`, the plugin's id (kebab-case), then its local
 * type (lowercase letters, digits, `-` and `_`).
 */
const pluginAttributeTypeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-_]*$/u, "Expected <pluginId>/<type>");

export const attributeTypeSchema = z.union([coreAttributeTypeSchema, pluginAttributeTypeSchema]);
export type AttributeType = z.infer<typeof attributeTypeSchema>;

export const isCoreAttributeType = (type: string): type is CoreAttributeType =>
  coreAttributeTypeSchema.safeParse(type).success;

/** Where an attribute's values live: a real column in the source table, or our overlay. */
export const ATTRIBUTE_STORAGES = ["column", "overlay"] as const;
type AttributeStorage = (typeof ATTRIBUTE_STORAGES)[number];

export const selectOptionColorSchema = z.enum([
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "indigo",
  "purple",
  "pink",
]);
export type SelectOptionColor = z.infer<typeof selectOptionColorSchema>;

/** The colors new options take in turn, the most distinct first. */
const NEW_OPTION_COLORS: readonly SelectOptionColor[] = [
  "blue",
  "green",
  "amber",
  "purple",
  "pink",
  "teal",
  "orange",
  "red",
  "indigo",
  "gray",
];

/**
 * The color of the option at `index` of a new list (one a person adds in the field editor, an
 * imported enum's values): the colors in turn, the most distinct first.
 */
export const newOptionColor = (index: number): SelectOptionColor =>
  NEW_OPTION_COLORS[index % NEW_OPTION_COLORS.length] ?? "gray";

const selectOptionSchema = z.object({
  color: selectOptionColorSchema.default("gray"),
  label: z.string().trim().min(1).max(80),
  /** The stored value. For introspected enums this is the enum label. */
  value: z.string().min(1).max(200),
});
export type SelectOption = z.infer<typeof selectOptionSchema>;

/** A many-to-one link: this object's `columns` reference `targetObjectId`'s `targetColumns`. */
const referenceConfigSchema = z
  .object({
    columns: z.array(z.string()).min(1).max(8),
    targetColumns: z.array(z.string()).min(1).max(8),
    targetObjectId: z.uuid(),
  })
  .refine(
    (reference) => reference.columns.length === reference.targetColumns.length,
    "Each column must map to one target column",
  );

const CURRENCY_CODE = "Use a three-letter currency code like USD.";
const RATING_MAX = "The maximum rating is a whole number from 1 to 10.";

/** The per-type parts every config may carry, besides a reference. */
const attributeConfigParts = {
  /** ISO 4217 code for `currency`. */
  currency: z
    .string()
    .length(3, CURRENCY_CODE)
    .toUpperCase()
    .regex(/^[A-Z]{3}$/u, CURRENCY_CODE)
    .optional(),
  /** Upper bound for `rating` (default 5). */
  max: z.number(RATING_MAX).int(RATING_MAX).min(1, RATING_MAX).max(10, RATING_MAX).optional(),
  options: z.array(selectOptionSchema).max(200).optional(),
  plugin: jsonObjectSchema.optional().describe("A plugin type's own config (see its JSON Schema)"),
};

/**
 * Per-type configuration as stored and returned. One flat object of optional parts keeps it a
 * closed type at the boundary; `plugin` carries a plugin type's own config, validated by that
 * plugin's schema.
 */
export const attributeConfigSchema = z.object({
  ...attributeConfigParts,
  reference: referenceConfigSchema.optional(),
});
export type AttributeConfig = z.infer<typeof attributeConfigSchema>;

/**
 * The config an attribute is created with. A reference names only the object it points at (id or
 * slug); the server derives its columns.
 */
export const attributeConfigInputSchema = z.object({
  ...attributeConfigParts,
  reference: z
    .object({ targetObject: objectRefSchema.describe("The object the reference points at") })
    .optional(),
});
export type AttributeConfigInput = z.infer<typeof attributeConfigInputSchema>;

/**
 * A change to an attribute's config: the parts given are merged into the stored config (objects
 * key by key, so `{ plugin: { prompt } }` keeps the rest of a plugin's config; lists and values
 * replace), then the whole is validated. A reference's target can't change.
 */
export const attributeConfigPatchSchema = z.object(attributeConfigParts);
export type AttributeConfigPatch = z.infer<typeof attributeConfigPatchSchema>;

/** Whether an attribute's column is still in its table (`missing` once a sync finds it gone). */
export const ATTRIBUTE_DRIFTS = ["ok", "missing"] as const;
type AttributeDrift = (typeof ATTRIBUTE_DRIFTS)[number];

/**
 * What an attribute's values allow, decided by the rules the record service enforces
 * (`crm/capabilities.ts` in `@repo/service`), so the grid, record pages and agents offer exactly
 * that.
 */
export interface AttributeCapabilities {
  /**
   * How filters on it run: the operators `operatorsFor` its type and this variant lists. Null when
   * it can't be filtered: its column is gone, its type is no longer registered, or its values are
   * stored in dataembed for an object without a key.
   */
  filterVariant: FilterVariant | null;
  /** Records can be sorted by it: only values stored in a column of the table that still exists. */
  sortable: boolean;
  /**
   * Whether a record write may set its value now: when a record is created (its key included),
   * and when one is updated (never its key). Never for system, read-only or missing columns, nor
   * on an object without a key; column values follow the object's `canInsert` / `canUpdate`,
   * while values stored in dataembed update even on a read-only source.
   */
  writable: { create: boolean; update: boolean };
}

export interface Attribute extends AttributeCapabilities {
  config: AttributeConfig;
  description: string | null;
  drift: AttributeDrift;
  id: string;
  isArray: boolean;
  isHidden: boolean;
  isNullable: boolean;
  isPrimaryKey: boolean;
  isReadOnly: boolean;
  isSystem: boolean;
  label: string;
  objectId: string;
  /** Source column for `storage: "column"`. */
  columnName: string | null;
  /** For column storage, the column's type as its source's kind spells it (`int4`, `text`). */
  sourceType: string | null;
  position: number;
  slug: string;
  storage: AttributeStorage;
  type: string;
}

/**
 * Whether an attribute's values are a column its table still has: what a query can sort by and
 * filter in the source (the attribute DTO and the service's row both fit).
 */
export const isColumnAttribute = <
  T extends Pick<Attribute, "columnName" | "drift" | "sourceType" | "storage">,
>(
  attribute: T,
): attribute is T & { columnName: string; sourceType: string } =>
  attribute.storage === "column" &&
  attribute.columnName !== null &&
  attribute.sourceType !== null &&
  attribute.drift === "ok";

/**
 * Whether a query can filter by an attribute: its values are overlay values (in our database) or
 * a column its table still has. A column gone from its table filters nothing.
 */
export const isFilterableAttribute = (
  attribute: Pick<Attribute, "columnName" | "drift" | "sourceType" | "storage">,
) => attribute.storage === "overlay" || isColumnAttribute(attribute);

/** Filter variant per attribute type, shared by the grid's filter menus and the compiler. */
const FILTER_VARIANTS = [
  "text",
  "number",
  "date",
  "boolean",
  "select",
  "multiSelect",
  "none",
] as const;
export type FilterVariant = (typeof FILTER_VARIANTS)[number];

interface CoreTypeMeta {
  /** One line on what it holds, as the field type picker shows it. */
  description: string;
  filterVariant: FilterVariant;
  /** Lucide icon name, kebab-case. */
  icon: string;
  label: string;
}

/** How each core type is named, drawn and filtered, wherever types are listed or shown. */
export const CORE_TYPE_META: Record<CoreAttributeType, CoreTypeMeta> = {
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
  date: { description: "A calendar day.", filterVariant: "date", icon: "calendar", label: "Date" },
  email: { description: "An email address.", filterVariant: "text", icon: "mail", label: "Email" },
  json: { description: "Structured JSON.", filterVariant: "none", icon: "braces", label: "JSON" },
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
  number: { description: "A number.", filterVariant: "number", icon: "hash", label: "Number" },
  phone: { description: "A phone number.", filterVariant: "text", icon: "phone", label: "Phone" },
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
  url: { description: "A link or domain.", filterVariant: "text", icon: "link", label: "URL" },
};
