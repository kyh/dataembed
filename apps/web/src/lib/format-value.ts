import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { formatDate, formatDateTime } from "./format";
import { valueText } from "./record-values";

const numberSchema = z.union([
  z.number(),
  z
    .string()
    .regex(/^-?\d+(?:\.\d+)?$/u)
    .transform(Number),
]);
const stringSchema = z.string();
const stringListSchema = z.array(z.string());

const currencyFormatters = new Map<string, Intl.NumberFormat>();
const currencyFormatter = (currency: string) => {
  let formatter = currencyFormatters.get(currency);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", { currency, style: "currency" });
    currencyFormatters.set(currency, formatter);
  }
  return formatter;
};

const numberFormatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });

const optionLabel = (attribute: Attribute, value: string) =>
  attribute.config.options?.find((option) => option.value === value)?.label ?? value;

/**
 * One attribute value as display text, in the same pinned locale and zone on server and client:
 * option labels for selects, formatted money and dates, "Yes"/"No" for checkboxes. References
 * and plugin values fall back to their raw text (callers render those richer).
 */
export const formatAttributeValue = (
  attribute: Attribute,
  value: JsonValue | undefined,
): string => {
  if (value === undefined || value === null || value === "") {
    return "";
  }
  switch (attribute.type) {
    case "checkbox": {
      return value === true ? "Yes" : "No";
    }
    case "number":
    case "rating": {
      const number = numberSchema.safeParse(value);
      return number.success ? numberFormatter.format(number.data) : valueText(value);
    }
    case "currency": {
      const number = numberSchema.safeParse(value);
      return number.success
        ? currencyFormatter(attribute.config.currency ?? "USD").format(number.data)
        : valueText(value);
    }
    case "date": {
      const text = stringSchema.safeParse(value);
      return text.success ? formatDate(`${text.data.slice(0, 10)}T00:00:00Z`) : valueText(value);
    }
    case "timestamp": {
      const text = stringSchema.safeParse(value);
      return text.success ? formatDateTime(text.data) : valueText(value);
    }
    case "select": {
      const text = stringSchema.safeParse(value);
      return text.success ? optionLabel(attribute, text.data) : valueText(value);
    }
    case "multi_select": {
      const list = stringListSchema.safeParse(value);
      return list.success
        ? list.data.map((item) => optionLabel(attribute, item)).join(", ")
        : valueText(value);
    }
    default: {
      return valueText(value);
    }
  }
};
