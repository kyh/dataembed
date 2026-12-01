import type { Field } from "@repo/contract/field/field-schema";
import { DEFAULT_RATING_MAX } from "@repo/contract/field/select-options";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { jsonFromText, jsonText } from "@repo/contract/value/value-text";
import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { AMOUNT_EXPECTED, NUMBER_EXPECTED } from "../values.ts";
import { currencyFormatOf } from "./format.ts";

type Builtin = (field: Field) => CellOpts;

export const shortTextCell: Builtin = () => ({ variant: "short-text" });
export const longTextCell: Builtin = () => ({ variant: "long-text" });
export const numberCell: Builtin = () => ({ expected: NUMBER_EXPECTED, variant: "number" });

export const currencyCell: Builtin = (field) => ({
  expected: AMOUNT_EXPECTED,
  formatOptions: currencyFormatOf(field),
  variant: "number",
});

export const ratingCell: Builtin = (field) => {
  const max = field.config.max ?? DEFAULT_RATING_MAX;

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

export const selectCell: Builtin = (field) => ({
  options: field.config.options ?? [],
  variant: "select",
});

export const multiSelectCell: Builtin = (field) => ({
  options: field.config.options ?? [],
  variant: "multi-select",
});

export const urlCell: Builtin = () => ({ variant: "url" });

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
