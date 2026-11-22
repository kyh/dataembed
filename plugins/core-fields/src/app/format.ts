import {
  formatDateForDisplay,
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  getNumberCellValue,
  parseLocalDate,
} from "@repo/datagrid/lib/data-grid-values";

import type { Attribute } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

export type FormatValue = NonNullable<FieldTypeAppBinding["format"]>;

export const currencyFormatOf = (attribute: Attribute) =>
  ({
    currency: attribute.config.currency ?? DEFAULT_CURRENCY,
    style: "currency",
  }) satisfies Intl.NumberFormatOptions;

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

const optionLabel = (attribute: Attribute, value: JsonValue) =>
  isText(value)
    ? (attribute.config.options?.find((option) => option.value === value)?.label ?? value)
    : valueText(value);

export const formatSelect: FormatValue = (attribute, value) => optionLabel(attribute, value);

export const formatMultiSelect: FormatValue = (attribute, value) =>
  Array.isArray(value)
    ? value.map((item) => optionLabel(attribute, item)).join(", ")
    : valueText(value);
