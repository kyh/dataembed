import type { Field, FieldType } from "@repo/contract/field/field-schema";
import { DEFAULT_RATING_MAX } from "@repo/contract/field/select-options";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { isText } from "@repo/contract/value/value-schema";
import { jsonFromText, jsonText } from "@repo/contract/value/value-text";
import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { AMOUNT_EXPECTED, NUMBER_EXPECTED } from "../values.ts";
import { currencyFormatOf, numberFormatOf } from "./format.ts";

type Builtin = (field: Field) => CellOpts;

const shortTextCell: Builtin = () => ({ variant: "short-text" });
const longTextCell: Builtin = () => ({ variant: "long-text" });

const numberCell: Builtin = (field) => ({
  expected: NUMBER_EXPECTED,
  formatOptions: numberFormatOf(field),
  variant: "number",
});

const currencyCell: Builtin = (field) => ({
  expected: AMOUNT_EXPECTED,
  formatOptions: currencyFormatOf(field),
  variant: "number",
});

const ratingCell: Builtin = (field) => {
  const max = field.config.max ?? DEFAULT_RATING_MAX;

  return {
    expected: `enter a whole number from 1 to ${max}`,
    max,
    min: 1,
    step: 1,
    variant: "number",
  };
};

const checkboxCell: Builtin = () => ({ variant: "checkbox" });
const dateCell: Builtin = () => ({ variant: "date" });
const timestampCell: Builtin = () => ({ variant: "date", withTime: true });

const selectCell: Builtin = (field) => ({
  options: field.config.options ?? [],
  variant: "select",
});

const multiSelectCell: Builtin = (field) => ({
  options: field.config.options ?? [],
  variant: "multi-select",
});

const urlCell: Builtin = () => ({ variant: "url" });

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

/** Each core field type's place in the grid: its built-in cell, codec and default width. */
export const CORE_FIELD_GRIDS = {
  checkbox: { builtin: checkboxCell, defaultWidth: 110 },
  currency: { builtin: currencyCell, defaultWidth: 140 },
  date: { builtin: dateCell, defaultWidth: 140 },
  email: { builtin: shortTextCell, defaultWidth: 180 },
  json: { builtin: longTextCell, codec: jsonCodec, defaultWidth: 260 },
  long_text: { builtin: longTextCell, defaultWidth: 260 },
  multi_select: { builtin: multiSelectCell, defaultWidth: 180 },
  number: { builtin: numberCell, defaultWidth: 140 },
  phone: { builtin: shortTextCell, defaultWidth: 180 },
  rating: { builtin: ratingCell, defaultWidth: 110 },
  record_reference: { defaultWidth: 180, editsInCell: true },
  select: { builtin: selectCell, defaultWidth: 180 },
  text: { builtin: shortTextCell, defaultWidth: 180 },
  timestamp: { builtin: timestampCell, defaultWidth: 180 },
  url: { builtin: urlCell, defaultWidth: 180 },
} satisfies Record<FieldType, FieldGridBinding>;
