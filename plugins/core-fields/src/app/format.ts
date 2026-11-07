/**
 * Core values as plain text, the same on the server render and the first client render: option
 * labels for selects, money in its currency, numbers with separators, "Yes"/"No" for checkboxes,
 * and dates and timestamps pinned to UTC, all in en-US. Once hydrated (`viewer`), numbers, dates
 * and timestamps read as the grid shows them: in the viewer's locale and zone.
 */
import {
  formatDateForDisplay,
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  getNumberCellValue,
  parseLocalDate,
} from "@repo/datagrid/lib/data-grid-values";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/crm/select-options";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isText } from "@repo/contract/crm/value-schema";
import { valueText } from "@repo/contract/crm/value-text";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

export type FormatValue = NonNullable<FieldTypeAppBinding["format"]>;

/** How a currency field's amounts read: money in its currency. */
export const currencyFormatOf = (attribute: Attribute): Intl.NumberFormatOptions => ({
  currency: attribute.config.currency ?? DEFAULT_CURRENCY,
  style: "currency",
});

const numberText = (
  value: JsonValue,
  { viewer }: { viewer: boolean },
  options?: Intl.NumberFormatOptions,
) => {
  const number = getNumberCellValue(value);
  return number === null
    ? valueText(value)
    : formatNumberCellValue(number, options, viewer ? undefined : "en-US");
};

export const formatNumber: FormatValue = (_attribute, value, context) => numberText(value, context);

export const formatCurrency: FormatValue = (attribute, value, context) =>
  numberText(value, context, currencyFormatOf(attribute));

export const formatCheckbox: FormatValue = (_attribute, value) => (value === true ? "Yes" : "No");

/**
 * A date or timestamp as `format` writes it. A connected Postgres also returns what no `Date`
 * reads or none reads right (`infinity`, BC values, years past 9999): those show as they are.
 */
const datedText = (value: JsonValue, format: (text: string) => string) => {
  if (!isText(value)) {
    return valueText(value);
  }
  return parseLocalDate(value) === null ? value : format(value);
};

export const formatDate: FormatValue = (_attribute, value, { viewer }) =>
  datedText(value, (text) =>
    viewer ? formatDateForDisplay(text) : formatPinnedDate(`${text.slice(0, 10)}T00:00:00Z`),
  );

export const formatTimestamp: FormatValue = (_attribute, value, { viewer }) =>
  datedText(value, (text) =>
    viewer ? formatDateForDisplay(text, { withTime: true }) : formatPinnedDateTime(text),
  );

/** A select value as its option's label; anything but text as its plain text. */
const optionLabel = (attribute: Attribute, value: JsonValue) =>
  isText(value)
    ? (attribute.config.options?.find((option) => option.value === value)?.label ?? value)
    : valueText(value);

export const formatSelect: FormatValue = (attribute, value) => optionLabel(attribute, value);

export const formatMultiSelect: FormatValue = (attribute, value) =>
  Array.isArray(value)
    ? value.map((item) => optionLabel(attribute, item)).join(", ")
    : valueText(value);
