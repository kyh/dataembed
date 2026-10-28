import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { coreAttributeTypeSchema } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { coerceBoolean, coerceDate, coerceNumber, parseWebUrl } from "@repo/plugin-sdk/util";

/** Core attribute types a model can fill from a web page. */
const extractableTypeSchema = coreAttributeTypeSchema.extract([
  "text",
  "long_text",
  "email",
  "phone",
  "url",
  "number",
  "currency",
  "date",
  "select",
  "checkbox",
]);
type ExtractableType = z.infer<typeof extractableTypeSchema>;

/** One attribute the extraction prompt asks for, keyed by its slug in the model's output. */
export interface ExtractField {
  attribute: Attribute;
  /** Allowed values for `select` (option values); empty for other types. */
  options: string[];
  type: ExtractableType;
}

const TEXT_MAX_CHARS = 10_000;
const MIN_PHONE_DIGITS = 5;

/**
 * Attributes a new record can take from a page: core text-ish types, writable, visible and
 * single-valued (selects need options to choose from).
 */
export const extractableFields = (attributes: readonly Attribute[]): ExtractField[] =>
  attributes.flatMap((attribute) => {
    const type = extractableTypeSchema.safeParse(attribute.type);
    if (
      !type.success ||
      attribute.isReadOnly ||
      attribute.isSystem ||
      attribute.isPrimaryKey ||
      attribute.isHidden ||
      attribute.isArray ||
      attribute.drift !== "ok"
    ) {
      return [];
    }
    const options = (attribute.config.options ?? []).map((option) => option.value);
    if (type.data === "select" && options.length === 0) {
      return [];
    }
    return [{ attribute, options, type: type.data }];
  });

const describeField = (field: ExtractField): string => {
  const base = field.attribute.description
    ? `${field.attribute.label}: ${field.attribute.description}`
    : field.attribute.label;
  switch (field.type) {
    case "date": {
      return `${base} (date as YYYY-MM-DD)`;
    }
    case "currency": {
      const { currency } = field.attribute.config;
      return currency ? `${base} (amount in ${currency})` : `${base} (amount)`;
    }
    default: {
      return base;
    }
  }
};

const fieldSchema = (field: ExtractField): z.ZodType<JsonValue> => {
  const description = describeField(field);
  switch (field.type) {
    case "number":
    case "currency": {
      return z.number().nullable().describe(description);
    }
    case "checkbox": {
      return z.boolean().nullable().describe(description);
    }
    case "select": {
      return z.enum(field.options).nullable().describe(description);
    }
    default: {
      return z.string().nullable().describe(description);
    }
  }
};

/**
 * The structured output for one candidate page: whether it is about one matching entity, its
 * name, and a nullable value per field (keyed by attribute slug). Every key is required and
 * nullable so providers with strict structured outputs accept it.
 */
export const buildExtractionSchema = (fields: readonly ExtractField[], entityLabel: string) =>
  z.object({
    isMatch: z
      .boolean()
      .describe(
        `True only if the page is dedicated to ONE specific ${entityLabel} that fits the request. False for lists, directories, articles, comparisons and unrelated pages.`,
      ),
    name: z.string().nullable().describe(`The ${entityLabel}'s name as the page states it`),
    values: z.object(
      Object.fromEntries(fields.map((field) => [field.attribute.slug, fieldSchema(field)])),
    ),
  });

const textSchema = z
  .string()
  .transform((text) => text.trim().slice(0, TEXT_MAX_CHARS))
  .pipe(z.string().min(1));
const coerceText = (field: ExtractField, text: string): string | null => {
  switch (field.type) {
    case "email": {
      const email = z.email().safeParse(text.trim().toLowerCase());
      return email.success ? email.data : null;
    }
    case "phone": {
      const digits = text.replaceAll(/\D/gu, "");
      return digits.length >= MIN_PHONE_DIGITS ? text.trim() : null;
    }
    case "url": {
      return parseWebUrl(text)?.toString() ?? null;
    }
    case "date": {
      return coerceDate(text);
    }
    case "select": {
      const wanted = text.trim().toLowerCase();
      const option = field.attribute.config.options?.find(
        (candidate) =>
          candidate.value.toLowerCase() === wanted || candidate.label.toLowerCase() === wanted,
      );
      return option?.value ?? null;
    }
    default: {
      return text;
    }
  }
};

/**
 * Turns a model's raw answer into a value the attribute accepts, or null when it doesn't fit
 * (invalid email, out-of-list option, non-numeric number). Never throws.
 */
export const coerceFieldValue = (field: ExtractField, raw: JsonValue): JsonValue => {
  switch (field.type) {
    case "number":
    case "currency": {
      return coerceNumber(raw);
    }
    case "checkbox": {
      return coerceBoolean(raw);
    }
    default: {
      const parsed = textSchema.safeParse(raw);
      return parsed.success ? coerceText(field, parsed.data) : null;
    }
  }
};

/** Coerces every extracted value and keys the non-null ones by attribute id. */
export const toRecordValues = (
  fields: readonly ExtractField[],
  extracted: Readonly<Record<string, JsonValue>>,
) =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const raw = extracted[field.attribute.slug];
      const value = raw === undefined ? null : coerceFieldValue(field, raw);
      return value === null ? [] : [[field.attribute.id, value] as const];
    }),
  );
