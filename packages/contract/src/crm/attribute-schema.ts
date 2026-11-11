import { z } from "zod";

import { qualifiedIdSchema } from "../plugin/type-id";
import { objectRefSchema } from "./ref-schema";
import { jsonObjectSchema } from "./value-schema";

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

export const attributeTypeSchema = z.union([coreAttributeTypeSchema, qualifiedIdSchema]);
export type AttributeType = z.infer<typeof attributeTypeSchema>;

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

/** The most distinct first. */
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

export const newOptionColor = (index: number): SelectOptionColor =>
  NEW_OPTION_COLORS[index % NEW_OPTION_COLORS.length] ?? "gray";

const selectOptionSchema = z.object({
  color: selectOptionColorSchema.default("gray"),
  label: z.string().trim().min(1).max(80),
  /** For an introspected enum, the enum label. */
  value: z.string().min(1).max(200),
});
export type SelectOption = z.infer<typeof selectOptionSchema>;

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
export const currencyCodeSchema = z
  .string()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/u, CURRENCY_CODE);
const RATING_MAX = "The maximum rating is a whole number from 1 to 10.";

export const AI_FILL_PROMPT_MAX_CHARS = 4000;
const NO_PROMPT = "Write a prompt.";

/** Kept on the field so the next fill reuses it. */
export const aiFillConfigSchema = z.object({
  prompt: z
    .string({ error: NO_PROMPT })
    .trim()
    .min(1, NO_PROMPT)
    .max(
      AI_FILL_PROMPT_MAX_CHARS,
      `Keep the prompt to ${AI_FILL_PROMPT_MAX_CHARS} characters or fewer.`,
    )
    .describe("What AI writes into the field for each record"),
});

const attributeConfigParts = {
  ai: aiFillConfigSchema.optional(),
  currency: currencyCodeSchema.optional(),
  /** Default 5. */
  max: z.number(RATING_MAX).int(RATING_MAX).min(1, RATING_MAX).max(10, RATING_MAX).optional(),
  options: z.array(selectOptionSchema).max(200).optional(),
  plugin: jsonObjectSchema
    .optional()
    .describe("A plugin field type's own config (none takes one yet)"),
};

/** One flat object of optional parts keeps it a closed type at the boundary. */
export const attributeConfigSchema = z.object({
  ...attributeConfigParts,
  reference: referenceConfigSchema.optional(),
});
export type AttributeConfig = z.infer<typeof attributeConfigSchema>;

/** A reference names only its target object; the server derives its columns. */
export const attributeConfigInputSchema = z.object({
  ...attributeConfigParts,
  reference: z
    .object({ targetObject: objectRefSchema.describe("The object the reference points at") })
    .optional(),
});
export type AttributeConfigInput = z.infer<typeof attributeConfigInputSchema>;

/**
 * Merged into the stored config (objects key by key, lists and values replace), then validated
 * whole. A reference's target can't change.
 */
export const attributeConfigPatchSchema = z.object(attributeConfigParts);
export type AttributeConfigPatch = z.infer<typeof attributeConfigPatchSchema>;

export const ATTRIBUTE_DRIFTS = ["ok", "missing"] as const;

// Options without the input's limits: a sync keeps a column's enum or `CHECK … IN` values as the
// database has them (a country enum's 250).
export const storedAttributeConfigSchema = attributeConfigSchema.extend({
  options: z
    .array(z.object({ color: selectOptionColorSchema, label: z.string(), value: z.string() }))
    .optional(),
});

export const filterVariantSchema = z.enum([
  "text",
  "number",
  "date",
  "boolean",
  "select",
  "multiSelect",
  "none",
]);
export type FilterVariant = z.infer<typeof filterVariantSchema>;

/** Decided by the record service's rules (`crm/capabilities.ts`): every client offers them. */
export const attributeCapabilitiesSchema = z.object({
  /** Null when its column is gone or its type is no longer registered. */
  filterVariant: filterVariantSchema.nullable(),
  sortable: z.boolean(),
  writable: z.object({ create: z.boolean(), update: z.boolean() }),
});
export type AttributeCapabilities = z.infer<typeof attributeCapabilitiesSchema>;

export const attributeSchema = attributeCapabilitiesSchema.extend({
  columnName: z.string(),
  config: storedAttributeConfigSchema,
  description: z.string().nullable(),
  drift: z.enum(ATTRIBUTE_DRIFTS),
  hasDefault: z.boolean(),
  id: z.string(),
  isArray: z.boolean(),
  isHidden: z.boolean(),
  isNullable: z.boolean(),
  /** Part of its object's key (derived from the object's primaryKey). */
  isPrimaryKey: z.boolean(),
  isReadOnly: z.boolean(),
  label: z.string(),
  objectId: z.string(),
  position: z.number(),
  slug: z.string(),
  /** As Postgres spells it: `int4`, `text`. */
  sourceType: z.string(),
  type: z.string(),
});
export type Attribute = z.infer<typeof attributeSchema>;

export const hasLiveColumn = (attribute: Pick<Attribute, "drift">): boolean =>
  attribute.drift === "ok";

/** A create must give it a value: a create may write it, and its column takes no null and has no default. */
export const isRequiredOnCreate = (
  column: Pick<Attribute, "hasDefault" | "isNullable">,
  writable: AttributeCapabilities["writable"],
): boolean => writable.create && !column.isNullable && !column.hasDefault;

/**
 * A sync adds a field for every column without one, so a field is deleted only once its column is
 * gone, a key field never. Null when it may be.
 */
export const attributeDeleteProblem = (
  attribute: Pick<Attribute, "drift" | "isPrimaryKey" | "label">,
): string | null => {
  if (attribute.isPrimaryKey) {
    return `${attribute.label} is a key column, which is never deleted.`;
  }
  switch (attribute.drift) {
    case "ok": {
      return `${attribute.label}'s column is still in its table, so the next sync would add the field back: hide it instead (isHidden).`;
    }
    case "missing": {
      return null;
    }
    default: {
      return attribute.drift satisfies never;
    }
  }
};

export const isVisibleAttribute = (attribute: Pick<Attribute, "isHidden">): boolean =>
  !attribute.isHidden;
