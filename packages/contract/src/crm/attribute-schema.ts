import { z } from "zod";

import { qualifiedIdSchema } from "../plugin/type-id";
import { objectRefSchema } from "./ref-schema";
import { jsonObjectSchema } from "./value-schema";

/** Core attribute types. Plugin types are `<pluginId>/<type>`. */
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

/** A core type, or a plugin's `<pluginId>/<type>` (`qualifiedIdSchema`). */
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

export const AI_FILL_PROMPT_MAX_CHARS = 4000;
const NO_PROMPT = "Write a prompt.";

/** How AI fills a field: kept on the field so the next fill reuses it. */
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
export type AiFillConfig = z.infer<typeof aiFillConfigSchema>;

/** The parts a config may carry (most of them per type), besides a reference. */
const attributeConfigParts = {
  ai: aiFillConfigSchema.optional(),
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

/**
 * A config as an attribute returns it: its options without the input's limits, since a sync keeps
 * a column's enum or `CHECK … IN` values as the database has them (a country enum's 250).
 */
const storedAttributeConfigSchema = attributeConfigSchema.extend({
  options: z
    .array(z.object({ color: selectOptionColorSchema, label: z.string(), value: z.string() }))
    .optional(),
});

/** Filter variant per attribute type, shared by the grid's filter menus and the compiler. */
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

/**
 * What an attribute's values allow, decided by the rules the record service enforces
 * (`crm/capabilities.ts` in `@repo/service`), so the grid, record pages and agents offer exactly
 * that.
 */
export const attributeCapabilitiesSchema = z.object({
  /**
   * How filters on it run: the operators `operatorsFor` its type and this variant lists. Null when
   * it can't be filtered: its column is gone, or its type is no longer registered.
   */
  filterVariant: filterVariantSchema.nullable(),
  /** Records can be sorted by it: only values stored in a column of the table that still exists. */
  sortable: z.boolean(),
  /**
   * Whether a record write may set its value now: when a record is created (its key included),
   * and when one is updated (never its key). Never for system, read-only or missing columns, nor
   * on an object without a key; otherwise as the object's `canInsert` / `canUpdate` allow.
   */
  writable: z.object({ create: z.boolean(), update: z.boolean() }),
});
export type AttributeCapabilities = z.infer<typeof attributeCapabilitiesSchema>;

export const attributeSchema = attributeCapabilitiesSchema.extend({
  /** The column in the source table that holds its values. */
  columnName: z.string(),
  config: storedAttributeConfigSchema,
  description: z.string().nullable(),
  drift: z.enum(ATTRIBUTE_DRIFTS),
  /** Its column fills itself when a create leaves it out: a default, identity or generated. */
  hasDefault: z.boolean(),
  id: z.string(),
  isArray: z.boolean(),
  isHidden: z.boolean(),
  isNullable: z.boolean(),
  isPrimaryKey: z.boolean(),
  isReadOnly: z.boolean(),
  label: z.string(),
  objectId: z.string(),
  position: z.number(),
  slug: z.string(),
  /** The column's type as Postgres spells it (`int4`, `text`). */
  sourceType: z.string(),
  type: z.string(),
});
export type Attribute = z.infer<typeof attributeSchema>;

/**
 * Whether an attribute's column is still in its table (a sync marks one gone `missing`): what a
 * query can read, sort by and filter (the attribute DTO and the service's row both fit).
 */
export const hasLiveColumn = (attribute: Pick<Attribute, "drift">): boolean =>
  attribute.drift === "ok";

/** Attributes the grid and record pages show: hidden ones stay in the schema only. */
export const isVisibleAttribute = (attribute: Pick<Attribute, "isHidden">): boolean =>
  !attribute.isHidden;
