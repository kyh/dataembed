/** The text in a record page field's input, and the value leaving it saves. */
import { getNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonFromText, jsonText, valueText } from "@/lib/record-values";

type InputKind = "text" | "email" | "tel" | "url" | "number" | "date" | "datetime-local" | "json";

/** The input a core attribute type edits in. */
export const inputKindOf = (type: string): InputKind => {
  switch (type) {
    case "email": {
      return "email";
    }
    case "phone": {
      return "tel";
    }
    case "url": {
      return "url";
    }
    case "number":
    case "currency":
    case "rating": {
      return "number";
    }
    case "date": {
      return "date";
    }
    case "timestamp": {
      return "datetime-local";
    }
    case "json": {
      return "json";
    }
    default: {
      return "text";
    }
  }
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

/** An input's text as the value to store; null clears the field, or for text that isn't one. */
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
 * What leaving an input with `text` saves: its value (`null` clears the field), or `undefined` to
 * keep the saved one: nothing changed, or the text isn't a value (a typo in a number, JSON that
 * doesn't parse), which keeps it rather than clearing it.
 */
export const valueToCommit = (
  kind: InputKind,
  text: string,
  initial: string,
): JsonValue | undefined => {
  if (text === initial) {
    return undefined;
  }
  const value = fromInputText(kind, text);
  return value === null && text.trim() !== "" ? undefined : value;
};
