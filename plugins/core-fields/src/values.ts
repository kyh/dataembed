// Numbers, ratings and checkboxes also take their text forms, so values typed into a grid or a CSV
// import read as people mean them.
import { z } from "zod";

import type { AttributeConfig } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_RATING_MAX, selectOptionList } from "@repo/contract/crm/select-options";
import { isCalendarDate, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";

const TEXT_MAX = 10_000;
const LONG_TEXT_MAX = 200_000;
const OPTION_VALUE_MAX = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const PHONE = /^\+?[\d\s().\-–]{3,40}(?:\s*(?:x|ext\.?)\s*\d{1,6})?$/iu;
/** An http(s) URL, or a bare host with an optional path (`acme.com`, `acme.com/pricing`). */
const URL_OR_DOMAIN = /^(?:https?:\/\/)?[^\s/?#@]+\.[^\s/?#@]+(?:[/?#]\S*)?$/iu;

const NUMBER_EXPECTED = "enter a number like 12000 or 0.5";
const AMOUNT_EXPECTED = "enter an amount like 12000 or 99.95, without a currency sign";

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

export const ratingValue = perConfig((config) =>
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

export const selectValue = perConfig((config) => {
  const values = optionValues(config);
  const expected = values.size > 0 ? `Pick one of: ${selectOptionList(config)}` : "Enter a value";
  return z
    .string({ error: expected })
    .min(1, expected)
    .max(OPTION_VALUE_MAX)
    .refine((value) => isOption(values, value), expected);
});

export const multiSelectValue = perConfig((config) => {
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
const emailSchema = z.string().trim().max(320).regex(EMAIL, "Enter a valid email address");
const phoneSchema = z.string().trim().max(50).regex(PHONE, "Enter a valid phone number");
const urlSchema = z
  .string()
  .trim()
  .max(2000)
  .regex(URL_OR_DOMAIN, "Enter a URL or domain like acme.com");
const textSchema = z.string().max(TEXT_MAX);
const longTextSchema = z.string().max(LONG_TEXT_MAX);
const referenceSchema = z.union([z.string().trim().min(1).max(1000), z.number()]);

export const checkboxValue = () => booleanValue;
export const numberFieldValue = () => numberSchema;
export const currencyValue = () => amountSchema;
export const dateValue = () => dateSchema;
export const timestampValue = () => timestampSchema;
export const emailValue = () => emailSchema;
export const phoneValue = () => phoneSchema;
export const urlValue = () => urlSchema;
export const textValue = () => textSchema;
export const longTextValue = () => longTextSchema;
export const jsonValue = () => jsonValueSchema;
export const referenceValue = () => referenceSchema;
