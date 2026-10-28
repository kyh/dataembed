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

/** A plugin attribute type id: `<pluginId>/<type>`, both kebab-case. */
export const pluginAttributeTypeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-_]*$/u, "Expected <pluginId>/<type>");

export const attributeTypeSchema = z.union([coreAttributeTypeSchema, pluginAttributeTypeSchema]);
export type AttributeType = z.infer<typeof attributeTypeSchema>;

export const isCoreAttributeType = (type: string): type is CoreAttributeType =>
  coreAttributeTypeSchema.safeParse(type).success;

/** Where an attribute's values live: a real column in the source table, or our overlay. */
export const attributeStorageSchema = z.enum(["column", "overlay"]);
export type AttributeStorage = z.infer<typeof attributeStorageSchema>;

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

export const selectOptionSchema = z.object({
  color: selectOptionColorSchema.default("gray"),
  label: z.string().trim().min(1).max(80),
  /** The stored value. For introspected enums this is the enum label. */
  value: z.string().min(1).max(200),
});
export type SelectOption = z.infer<typeof selectOptionSchema>;

/** A many-to-one link: this object's `columns` reference `targetObjectId`'s `targetColumns`. */
export const referenceConfigSchema = z
  .object({
    columns: z.array(z.string()).min(1).max(8),
    targetColumns: z.array(z.string()).min(1).max(8),
    targetObjectId: z.uuid(),
  })
  .refine(
    (reference) => reference.columns.length === reference.targetColumns.length,
    "Each column must map to one target column",
  );
export type ReferenceConfig = z.infer<typeof referenceConfigSchema>;

/** The per-type parts every config may carry, besides a reference. */
const attributeConfigParts = {
  /** ISO 4217 code for `currency`. */
  currency: z
    .string()
    .length(3)
    .toUpperCase()
    .regex(/^[A-Z]{3}$/u, "Use an ISO 4217 code like USD")
    .optional(),
  /** Upper bound for `rating` (default 5). */
  max: z.number().int().min(1).max(10).optional(),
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

export const attributeDriftSchema = z.enum(["ok", "missing"]);
export type AttributeDrift = z.infer<typeof attributeDriftSchema>;

export interface Attribute {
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
  pgType: string | null;
  position: number;
  slug: string;
  storage: AttributeStorage;
  type: string;
}

/** Filter variant per attribute type, shared by the grid's filter menus and the compiler. */
export const FILTER_VARIANTS = [
  "text",
  "number",
  "date",
  "boolean",
  "select",
  "multiSelect",
  "none",
] as const;
export type FilterVariant = (typeof FILTER_VARIANTS)[number];

export const CORE_FILTER_VARIANT: Record<CoreAttributeType, FilterVariant> = {
  checkbox: "boolean",
  currency: "number",
  date: "date",
  email: "text",
  json: "none",
  long_text: "text",
  multi_select: "multiSelect",
  number: "number",
  phone: "text",
  rating: "number",
  record_reference: "none",
  select: "select",
  text: "text",
  timestamp: "date",
  url: "text",
};
