/**
 * What a written value of each core type must be, given its field's config: the schema the record
 * service parses one non-null value with (`parseFieldValue`); its output is what gets stored.
 * Numbers, ratings and checkboxes also take their text forms, so values typed into a grid or a
 * CSV import read as people mean them. Refusals say what to enter instead.
 */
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
 * A number, or numeric text (kept as text unless it round-trips exactly, so no digit is lost).
 * `expected` says what to enter instead, with an example.
 */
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

export const ratingValue = (config: AttributeConfig) =>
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
    );

const booleanValue = z.union([
  z.boolean(),
  z.stringbool({ case: "sensitive", falsy: ["false"], truthy: ["true"] }),
]);

const optionValues = (config: AttributeConfig) =>
  new Set((config.options ?? []).map((option) => option.value));

/** Whether `value` is an allowed option. With no options defined, any value is (free-form). */
const isOption = (values: ReadonlySet<string>, value: string) =>
  values.size === 0 || values.has(value);

/** `items` less those the field doesn't allow: what a select list can be saved with. */
export const allowedOptions = (config: AttributeConfig, items: readonly string[]) => {
  const values = optionValues(config);
  return items.filter((item) => isOption(values, item));
};

export const selectValue = (config: AttributeConfig) => {
  const values = optionValues(config);
  const expected = values.size > 0 ? `Pick one of: ${selectOptionList(config)}` : "Enter a value";
  return z
    .string({ error: expected })
    .min(1, expected)
    .max(OPTION_VALUE_MAX)
    .refine((value) => isOption(values, value), expected);
};

export const multiSelectValue = (config: AttributeConfig) => {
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
};

/** A checkbox: true or false, or their text. */
export const checkboxValue = () => booleanValue;
export const numberFieldValue = () => numberValue(NUMBER_EXPECTED);
export const currencyValue = () => numberValue(AMOUNT_EXPECTED);
export const dateValue = () =>
  z.string().trim().refine(isCalendarDate, "Use a date like 2025-01-31");
export const timestampValue = () =>
  z.string().trim().refine(isIsoTimestamp, "Use an ISO date-time like 2025-01-31T09:30:00Z");
export const emailValue = () =>
  z.string().trim().max(320).regex(EMAIL, "Enter a valid email address");
export const phoneValue = () =>
  z.string().trim().max(50).regex(PHONE, "Enter a valid phone number");
export const urlValue = () =>
  z.string().trim().max(2000).regex(URL_OR_DOMAIN, "Enter a URL or domain like acme.com");
export const textValue = () => z.string().max(TEXT_MAX);
export const longTextValue = () => z.string().max(LONG_TEXT_MAX);
export const jsonValue = () => jsonValueSchema;
/** A referenced record's id: its key's text, or a number key. */
export const referenceValue = () => z.union([z.string().trim().min(1).max(1000), z.number()]);
