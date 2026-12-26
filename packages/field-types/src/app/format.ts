import type { Field } from "@repo/contract/field/field-schema";
import { isIdentifier } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { valueText } from "@repo/contract/value/value-text";
import {
  formatDateForDisplay,
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  getNumberCellValue,
  parseLocalDate,
} from "@repo/datagrid/lib/data-grid-values";
import type { FieldTypeAppBinding } from "@repo/plugin-sdk/contributions/field-type-app";

export type FormatValue = NonNullable<FieldTypeAppBinding["format"]>;

export const currencyFormatOf = (field: Field) =>
  ({
    currency: field.config.currency ?? DEFAULT_CURRENCY,
    style: "currency",
  }) satisfies Intl.NumberFormatOptions;

export const numberFormatOf = (field: Field) =>
  ({ useGrouping: !isIdentifier(field) }) satisfies Intl.NumberFormatOptions;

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

export const formatNumber: FormatValue = (field, value, context) =>
  numberText(value, context, numberFormatOf(field));

export const formatCurrency: FormatValue = (field, value, context) =>
  numberText(value, context, currencyFormatOf(field));

export const formatCheckbox: FormatValue = (_field, value) => (value === true ? "Yes" : "No");

const datedText = (value: JsonValue, format: (text: string) => string) => {
  if (!isText(value)) {
    return valueText(value);
  }

  return parseLocalDate(value) === null ? value : format(value);
};

export const formatDate: FormatValue = (_field, value, { viewer }) =>
  datedText(value, (text) =>
    viewer ? formatDateForDisplay(text) : formatPinnedDate(`${text.slice(0, 10)}T00:00:00Z`),
  );

export const formatTimestamp: FormatValue = (_field, value, { viewer }) =>
  datedText(value, (text) =>
    viewer ? formatDateForDisplay(text, { withTime: true }) : formatPinnedDateTime(text),
  );

const optionLabel = (field: Field, value: JsonValue) =>
  isText(value)
    ? (field.config.options?.find((option) => option.value === value)?.label ?? value)
    : valueText(value);

export const formatSelect: FormatValue = (field, value) => optionLabel(field, value);

export const formatMultiSelect: FormatValue = (field, value) =>
  Array.isArray(value)
    ? value.map((item) => optionLabel(field, item)).join(", ")
    : valueText(value);
