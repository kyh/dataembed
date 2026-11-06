/**
 * How core fields sit in the records grid: the grid's built-in cell each one edits in, and how a
 * JSON field travels through its long-text cell (as compact JSON text, read back on write).
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { DEFAULT_RATING_MAX } from "@repo/contract/crm/select-options";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isText } from "@repo/contract/crm/value-schema";
import { jsonFromText, jsonText } from "@repo/contract/crm/value-text";
import type { CellOpts } from "@repo/datagrid/lib/data-grid-types";
import type { FieldGridBinding } from "@repo/plugin-sdk/contributions/field-type-app";

import { currencyFormatOf } from "./format";

type Builtin = (attribute: Attribute) => CellOpts;

export const shortTextCell: Builtin = () => ({ variant: "short-text" });
export const longTextCell: Builtin = () => ({ variant: "long-text" });
export const numberCell: Builtin = () => ({ variant: "number" });
export const currencyCell: Builtin = (attribute) => ({
  formatOptions: currencyFormatOf(attribute),
  variant: "number",
});
export const ratingCell: Builtin = (attribute) => ({
  max: attribute.config.max ?? DEFAULT_RATING_MAX,
  min: 1,
  step: 1,
  variant: "number",
});
export const checkboxCell: Builtin = () => ({ variant: "checkbox" });
export const dateCell: Builtin = () => ({ variant: "date" });
/** An instant: the cell shows and edits it in the viewer's zone, keeping the time of day. */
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

/**
 * JSON values edit as compact JSON text in the long-text cell, and are read back on write: empty
 * text clears the field, text that isn't JSON is no value (the grid leaves it unsaved).
 */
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
