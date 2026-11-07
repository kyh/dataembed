/**
 * Values as text, the same on the server and in the browser: the text forms numbers, dates and
 * timestamps travel in (what a filter value, a written value and the database's own text are
 * checked against; a date alone is `isCalendarDate`), any value as plain text, and a JSON field's
 * value as the text it is edited in.
 */
import type { JsonValue } from "./value-schema";
import { isCalendarDate, isJsonObject, jsonValueSchema } from "./value-schema";

const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const ISO_TIMESTAMP_INPUT =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[Tt ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:[Zz]|[+-](?<offsetHour>\d{2})(?::?(?<offsetMinute>\d{2}))?)?)?$/u;

const inRange = (text: string | undefined, max: number) =>
  text === undefined || Number(text) <= max;

/**
 * True for an ISO 8601 date or date-time with an optional offset (`Z`, `+05`, `+05:30`) — what
 * Postgres accepts for timestamp input; also the `YYYY-MM-DD HH:MM:SS+00` form Postgres prints.
 */
export const isIsoTimestamp = (text: string) => {
  const parts = ISO_TIMESTAMP_INPUT.exec(text)?.groups;
  return (
    parts !== undefined &&
    isCalendarDate(parts.date ?? "") &&
    inRange(parts.hour, 23) &&
    inRange(parts.minute, 59) &&
    inRange(parts.second, 60) &&
    inRange(parts.offsetHour, 15) &&
    inRange(parts.offsetMinute, 59)
  );
};

/** True for a decimal number in plain or exponent notation, however long a stored one runs. */
export const isDecimalText = (text: string): text is `${number}` => DECIMAL_TEXT.test(text);

/** True for a finite decimal number in plain or exponent notation. */
export const isNumericText = (text: string) => text.length <= 100 && isDecimalText(text);

/** A double holds every decimal of up to this many significant digits. */
export const MAX_EXACT_DIGITS = 15;

/** How many significant digits a decimal's text writes: outer zeros don't count. */
export const significantDigits = (text: string) => {
  const [mantissa = ""] = text.replace(/^[+-]/u, "").split(/[eE]/u);
  return mantissa.replace(".", "").replace(/^0+/u, "").replace(/0+$/u, "").length;
};

/** How many decimals a decimal's text writes, its exponent applied: trailing zeros don't count. */
export const fractionDigits = (text: string) => {
  const [mantissa = "", exponent = "0"] = text.split(/[eE]/u);
  const [, fraction = ""] = mantissa.split(".");
  return Math.max(0, fraction.replace(/0+$/u, "").length - Number(exponent));
};

/** A record value as plain text: scalars as they are, lists comma-joined, objects as JSON. */
export const valueText = (value: JsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return "";
  }
  if (Array.isArray(value)) {
    return value.map((item) => valueText(item)).join(", ");
  }
  return isJsonObject(value) ? JSON.stringify(value) : String(value);
};

/** A JSON field's value as the text it is edited in (`indent` spaces per level); "" for none. */
export const jsonText = (value: JsonValue | undefined, indent?: number): string =>
  value === undefined || value === null ? "" : JSON.stringify(value, null, indent);

/**
 * The value a JSON field's text holds: null for empty text (the field is cleared), undefined for
 * text that isn't JSON.
 */
export const jsonFromText = (text: string): JsonValue | undefined => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  try {
    const parsed = jsonValueSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
