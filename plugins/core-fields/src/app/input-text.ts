import { getIsSameCellValue, getNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonFromText, jsonText, valueText } from "@repo/contract/crm/value-text";

export type InputKind =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "date"
  | "datetime-local"
  | "json";

const pad = (value: number) => String(value).padStart(2, "0");

const toLocalDateTimeText = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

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

// A number more precise than a double stays text, which the record service keeps as typed.
const fromInputText = (kind: InputKind, text: string): JsonValue => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  if (kind === "number") {
    return getNumberCellValue(trimmed);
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
 * `undefined` keeps the saved value: nothing changed (`1.50` over `1.5`), or the text isn't a value
 * (a typo in a number, JSON that doesn't parse). So does `badInput`: a part-typed date reads as "",
 * exactly as a cleared one does, and only the input's validity flag tells them apart.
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
  if (kind === "number" && getIsSameCellValue(initial, value, "number")) {
    return undefined;
  }
  return value === null && text.trim() !== "" ? undefined : value;
};
