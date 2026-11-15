// Numbers, ratings and checkboxes also take their text forms, so values typed into a grid or a CSV
// import read as people mean them.
import { z } from "zod";

import type { AttributeConfig, CoreAttributeType } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_RATING_MAX, selectOptionList } from "@repo/contract/crm/select-options";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate, jsonValueSchema } from "@repo/contract/crm/value-schema";
import {
  isEmailText,
  isIsoTimestamp,
  isNumericText,
  isUrlOrDomain,
} from "@repo/contract/crm/value-text";

import { currencyConfig, optionsConfig, ratingConfig, referenceConfig } from "./config";

const TEXT_MAX = 10_000;
const LONG_TEXT_MAX = 200_000;
const OPTION_VALUE_MAX = 200;
const PHONE = /^\+?[\d\s().\-–]{3,40}(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/iu;

export const NUMBER_EXPECTED = "enter a number like 12000 or 0.5";
export const AMOUNT_EXPECTED = "enter an amount like 12000 or 99.95, without a currency sign";

/**
 * A value is parsed once per record and field, so a field's schema is built once per config
 * object: building one costs far more than a parse.
 */
const perConfig = <T>(build: (config: AttributeConfig) => T) => {
  const built = new WeakMap<AttributeConfig, T>();
  return (config: AttributeConfig): T => {
    const cached = built.get(config);
    if (cached !== undefined) {
      return cached;
    }
    const schema = build(config);
    built.set(config, schema);
    return schema;
  };
};

/** Numeric text stays text unless it round-trips exactly, so nothing is lost. */
const numberValue = (expected: string) =>
  z.union(
    [
      z.number(),
      z
        .string()
        .trim()
        .refine(isNumericText, expected)
        .transform((text) => (String(Number(text)) === text ? Number(text) : text)),
    ],
    { error: expected },
  );

const ratingValue = perConfig((config) =>
  z
    .union([
      z.number(),
      z
        .string()
        .trim()
        .regex(/^\d{1,2}$/u, "Enter a whole number")
        .transform(Number),
    ])
    .pipe(
      z
        .number()
        .int("Enter a whole number")
        .min(1)
        .max(config.max ?? DEFAULT_RATING_MAX),
    ),
);

const booleanValue = z.union([
  z.boolean(),
  z.stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] }),
]);

const optionValues = (config: AttributeConfig) =>
  new Set((config.options ?? []).map((option) => option.value));

const isOption = (values: ReadonlySet<string>, value: string) =>
  values.size === 0 || values.has(value);

export const allowedOptions = (config: AttributeConfig, items: readonly string[]) => {
  const values = optionValues(config);
  return items.filter((item) => isOption(values, item));
};

const selectValue = perConfig((config) => {
  const values = optionValues(config);
  const expected = values.size > 0 ? `Pick one of: ${selectOptionList(config)}` : "Enter a value";
  return z
    .string({ error: expected })
    .min(1, expected)
    .max(OPTION_VALUE_MAX)
    .refine((value) => isOption(values, value), expected);
});

const multiSelectValue = perConfig((config) => {
  const values = optionValues(config);
  const expected =
    values.size > 0 ? `Pick any of: ${selectOptionList(config)}` : "Enter a list of values";
  return z
    .array(z.string({ error: expected }).min(1, expected).max(OPTION_VALUE_MAX), {
      error: expected,
    })
    .max(200)
    .refine((items) => items.every((item) => isOption(values, item)), expected)
    .transform((items) => [...new Set(items)]);
});

const numberSchema = numberValue(NUMBER_EXPECTED);
const amountSchema = numberValue(AMOUNT_EXPECTED);
const dateSchema = z.string().trim().refine(isCalendarDate, "Use a date like 2025-01-31");
const timestampSchema = z
  .string()
  .trim()
  .refine(isIsoTimestamp, "Use an ISO date-time like 2025-01-31T09:30:00Z");
const emailSchema = z.string().trim().max(320).refine(isEmailText, "Enter a valid email address");
const phoneSchema = z.string().trim().max(50).regex(PHONE, "Enter a valid phone number");
const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine(isUrlOrDomain, "Enter a URL or domain like acme.com");
const textSchema = z.string().max(TEXT_MAX);
const longTextSchema = z.string().max(LONG_TEXT_MAX);
const referenceSchema = z.union([z.string().trim().min(1).max(1000), z.number()]);

/** Every member optional: what a type leaves out takes the record service's default. */
export interface FieldTypeServerBinding {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue?: true;
  /** Normalizes the parsed attribute.config (defaults, refusals); default: the type takes none. */
  config?: z.ZodType<AttributeConfig>;
  /** Validates one written non-null value from the field's config; its output is stored. Default: any JSON. */
  value?: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

/** The rules the record service checks; the record editor checks a draft by the same ones. */
export const SERVER_BINDINGS = {
  checkbox: { value: () => booleanValue },
  currency: { config: currencyConfig, value: () => amountSchema },
  date: { value: () => dateSchema },
  email: { value: () => emailSchema },
  json: { value: () => jsonValueSchema },
  long_text: { blankIsValue: true, value: () => longTextSchema },
  multi_select: { config: optionsConfig, value: multiSelectValue },
  number: { value: () => numberSchema },
  phone: { value: () => phoneSchema },
  rating: { config: ratingConfig, value: ratingValue },
  record_reference: { config: referenceConfig, value: () => referenceSchema },
  select: { config: optionsConfig, value: selectValue },
  text: { blankIsValue: true, value: () => textSchema },
  timestamp: { value: () => timestampSchema },
  url: { value: () => urlSchema },
} satisfies Record<CoreAttributeType, FieldTypeServerBinding>;
