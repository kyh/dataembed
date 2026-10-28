import { formatDateForDisplay, getNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { formatDate, formatDateTime } from "./format";
import { valueText } from "./record-values";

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

const isText = (value: JsonValue): value is string => typeof value === "string";

/** A select value as its option's label; anything but a string as its plain text. */
const optionText = (attribute: Attribute, value: JsonValue) =>
  isText(value)
    ? (attribute.config.options?.find((option) => option.value === value)?.label ?? value)
    : valueText(value);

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
      const number = getNumberCellValue(value);
      return number === null ? valueText(value) : numberFormatter.format(number);
    }
    case "currency": {
      const number = getNumberCellValue(value);
      return number === null
        ? valueText(value)
        : currencyFormatter(attribute.config.currency ?? "USD").format(number);
    }
    case "date": {
      return isText(value) ? formatDate(`${value.slice(0, 10)}T00:00:00Z`) : valueText(value);
    }
    case "timestamp": {
      return isText(value) ? formatDateTime(value) : valueText(value);
    }
    case "select": {
      return optionText(attribute, value);
    }
    case "multi_select": {
      return Array.isArray(value)
        ? value.map((item) => optionText(attribute, item)).join(", ")
        : valueText(value);
    }
    default: {
      return valueText(value);
    }
  }
};

/**
 * `formatAttributeValue` for the viewer: once hydrated, dates and timestamps read as the grid
 * shows them (the viewer's locale and zone, `formatDateForDisplay`); before that, the pinned UTC
 * text the server rendered, so hydration matches.
 */
export const formatAttributeValueForViewer = (
  attribute: Attribute,
  value: JsonValue | undefined,
  hydrated: boolean,
): string => {
  const isDate = attribute.type === "date" || attribute.type === "timestamp";
  const text = valueText(value);
  return isDate && hydrated && text !== ""
    ? formatDateForDisplay(text, { withTime: attribute.type === "timestamp" })
    : formatAttributeValue(attribute, value);
};
