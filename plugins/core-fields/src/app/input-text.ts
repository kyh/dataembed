/** The text in a record page field's input, and the value leaving it saves. */
import { getNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isNumericText, jsonFromText, jsonText, valueText } from "@repo/contract/crm/value-text";

/** The input a core field edits in: its HTML input type, or a number or JSON text. */
export type InputKind =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  | "datetime-local"
  | "json";

/** A double holds every decimal of up to this many significant digits. */
const MAX_EXACT_DIGITS = 15;

const significantDigits = (text: string) => {
  const [mantissa = ""] = text.replace(/^[+-]/u, "").split(/[eE]/u);
  return mantissa.replace(".", "").replace(/^0+/u, "").replace(/0+$/u, "").length;
};

const pad = (value: number) => String(value).padStart(2, "0");

/** An instant as a `datetime-local` input's text, in the viewer's time zone. */
const toLocalDateTimeText = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * The stored value as an input's text: timestamps as `YYYY-MM-DDTHH:mm` in the viewer's zone, JSON
 * indented.
 */
export const toInputText = (kind: InputKind, value: JsonValue | undefined): string => {
  if (kind === "json") {
    return jsonText(value, 2);
  }
  const text = valueText(value);
  if (kind === "date") {
    return text.slice(0, 10);
  }
  if (kind === "datetime-local") {
    return text === "" ? "" : toLocalDateTimeText(text);
  }
  return text;
};

/**
 * An input's text as the value to store; null clears the field, or for text that isn't one. A
 * number with more digits than a double holds stays text, which the record service keeps as typed.
 */
const fromInputText = (kind: InputKind, text: string): JsonValue => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  if (kind === "number") {
    return isNumericText(trimmed) && significantDigits(trimmed) > MAX_EXACT_DIGITS
      ? trimmed
      : getNumberCellValue(trimmed);
  }
  if (kind === "json") {
    return jsonFromText(trimmed) ?? null;
  }
  if (kind === "datetime-local") {
    // No offset in the text: `Date` reads it as the viewer's local time.
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return kind === "text" ? text : trimmed;
};

/**
 * What leaving an input with `text` saves: its value (`null` clears the field), or `undefined` to
 * keep the saved one: nothing changed, or the text isn't a value (a typo in a number, JSON that
 * doesn't parse), which keeps it rather than clearing it. So does `badInput`, the input's own
 * validity flag: a date left part-typed reads as "", exactly as a cleared one does, and only this
 * tells them apart.
 */
export const valueToCommit = (
  kind: InputKind,
  text: string,
  initial: string,
  badInput = false,
): JsonValue | undefined => {
  if (text === initial || badInput) {
    return undefined;
  }
  const value = fromInputText(kind, text);
  return value === null && text.trim() !== "" ? undefined : value;
};
