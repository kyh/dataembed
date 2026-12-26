import { z } from "zod";

import { objectRefSchema } from "../object/object-ref.ts";

export const CORE_FIELD_TYPES = [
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

export const fieldTypeSchema = z.enum(CORE_FIELD_TYPES);

export type FieldType = z.infer<typeof fieldTypeSchema>;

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

export const newOptionColor = (index: number) =>
  (NEW_OPTION_COLORS[index % NEW_OPTION_COLORS.length] ?? "gray") satisfies SelectOptionColor;

const selectOptionSchema = z.object({
  color: selectOptionColorSchema.default("gray").describe("The option's badge color"),
  label: z.string().trim().min(1).max(80).describe("The option's name as people see it"),
  value: z
    .string()
    .min(1)
    .max(200)
    .describe("What a record stores for it, and what filters and writes name, e.g. won"),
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

export const SELECT_OPTIONS_MAX = 200;

const fieldConfigParts = {
  ai: aiFillConfigSchema
    .optional()
    .describe("AI fill: the prompt kept on the field for its next fill to reuse"),
  currency: currencyCodeSchema
    .optional()
    .describe("A currency field's three-letter ISO 4217 code, e.g. EUR (default USD)"),
  max: z
    .number(RATING_MAX)
    .int(RATING_MAX)
    .min(1, RATING_MAX)
    .max(10, RATING_MAX)
    .optional()
    .describe("A rating field's highest rating, 1 to 10 (default 5)"),
  options: z
    .array(selectOptionSchema)
    .max(SELECT_OPTIONS_MAX)
    .optional()
    .describe(
      "A select or multi_select field's options in order, values unique; a list replaces the whole list",
    ),
};

/** One flat object of optional parts keeps it a closed type at the boundary. */
export const fieldConfigSchema = z.object({
  ...fieldConfigParts,
  reference: referenceConfigSchema.optional(),
});

export type FieldConfig = z.infer<typeof fieldConfigSchema>;

const fieldConfigInputSchema = z.object({
  ...fieldConfigParts,
  reference: z
    .object({ targetObject: objectRefSchema.describe("The object the reference points at") })
    .optional()
    .describe("A record_reference field's target"),
});

/** A reference names only its target object; the server derives its columns. */
export type FieldConfigInput = z.infer<typeof fieldConfigInputSchema>;

/**
 * Merged into the stored config (objects key by key, lists and values replace), then validated
 * whole. A reference's target can't change.
 */
export const fieldConfigPatchSchema = z.object(fieldConfigParts);

export const storedFieldConfigSchema = fieldConfigSchema.extend({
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

const fieldCapabilitiesSchema = z.object({
  filterVariant: filterVariantSchema.nullable(),
  sortable: z.boolean(),
  writable: z.object({ create: z.boolean(), update: z.boolean() }),
});

export type FieldCapabilities = z.infer<typeof fieldCapabilitiesSchema>;

export const fieldSchema = fieldCapabilitiesSchema.extend({
  config: storedFieldConfigSchema,
  description: z.string().nullable(),
  hasDefault: z.boolean(),
  hidden: z.boolean(),
  id: z.string(),
  isArray: z.boolean(),
  /** Part of its object's key (derived from the object's keyColumns). */
  isPrimaryKey: z.boolean(),
  label: z.string(),
  /** Its column is gone from its table. */
  missing: z.boolean(),
  nullable: z.boolean(),
  objectId: z.string(),
  position: z.number(),
  readOnly: z.boolean(),
  slug: z.string(),
  sourceColumn: z.string(),
  /** As Postgres spells it: `int4`, `text`. */
  sourceType: z.string(),
  type: z.string(),
});

export type Field = z.infer<typeof fieldSchema>;

const ID_COLUMN = /(?:^|_)(?:id|ID)$|[a-z\d]I[dD]$/u;

/** Whether its values name a record rather than count something: a key's, or an id column's. A number there reads whole, with no separators. */
export const isIdentifier = ({
  isPrimaryKey,
  sourceColumn,
}: Pick<Field, "isPrimaryKey" | "sourceColumn">) => isPrimaryKey || ID_COLUMN.test(sourceColumn);

export const hasLiveColumn = (field: Pick<Field, "missing">) => !field.missing;

/** A create must give it a value: a create may write it, and its column takes no null and has no default. */
export const isRequiredOnCreate = (
  column: Pick<Field, "hasDefault" | "nullable">,
  writable: FieldCapabilities["writable"],
) => writable.create && !column.nullable && !column.hasDefault;

/**
 * A sync adds a field for every column without one, so a field is deleted only once its column is
 * gone, a key field never. Null when it may be.
 */
export const fieldDeleteProblem = (field: Pick<Field, "isPrimaryKey" | "label" | "missing">) => {
  if (field.isPrimaryKey) {
    return `${field.label} is a key column, which is never deleted.`;
  }

  return field.missing
    ? null
    : `${field.label}'s column is still in its table, so the next sync would add the field back: hide it instead (hidden).`;
};

export const isVisibleField = (field: Pick<Field, "hidden">) => !field.hidden;

const FAMILIES: readonly (readonly FieldType[])[] = [
  ["text", "long_text", "email", "phone", "url", "select"],
  ["number", "currency"],
];

/** The types a field may be shown as: its own family's, so the column's values still read. */
export const displayTypesOf = (type: FieldType) =>
  FAMILIES.find((family) => family.includes(type)) ?? [type];
