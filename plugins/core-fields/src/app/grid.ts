import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_RATING_MAX } from "@repo/contract/crm/select-options";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isText } from "@repo/contract/crm/value-schema";
import { jsonFromText, jsonText } from "@repo/contract/crm/value-text";
import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { AMOUNT_EXPECTED, NUMBER_EXPECTED } from "../values";
import { currencyFormatOf } from "./format";

type Builtin = (attribute: Attribute) => CellOpts;

export const shortTextCell: Builtin = () => ({ variant: "short-text" });
export const longTextCell: Builtin = () => ({ variant: "long-text" });
export const numberCell: Builtin = () => ({ expected: NUMBER_EXPECTED, variant: "number" });
export const currencyCell: Builtin = (attribute) => ({
  expected: AMOUNT_EXPECTED,
  formatOptions: currencyFormatOf(attribute),
  variant: "number",
});
export const ratingCell: Builtin = (attribute) => {
  const max = attribute.config.max ?? DEFAULT_RATING_MAX;
  return {
    expected: `enter a whole number from 1 to ${max}`,
    max,
    min: 1,
    step: 1,
    variant: "number",
  };
};
export const checkboxCell: Builtin = () => ({ variant: "checkbox" });
export const dateCell: Builtin = () => ({ variant: "date" });
export const timestampCell: Builtin = () => ({ variant: "date", withTime: true });
export const selectCell: Builtin = (attribute) => ({
  options: attribute.config.options ?? [],
  variant: "select",
});
export const multiSelectCell: Builtin = (attribute) => ({
  options: attribute.config.options ?? [],
  variant: "multi-select",
});
export const urlCell: Builtin = () => ({ variant: "url" });

// Text that isn't JSON is no value: the grid leaves it unsaved.
export const jsonCodec: NonNullable<FieldGridBinding["codec"]> = {
  expected: {
    example: 'Write a JSON value, like {"plan": "pro"}, ["a", "b"] or "text".',
    name: "JSON",
  },
  fromCell: (cell: JsonValue) => (isText(cell) ? jsonFromText(cell) : cell),
  toCell: (value) => {
    const text = jsonText(value);
    return text === "" ? null : text;
  },
};
