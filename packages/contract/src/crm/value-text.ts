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

/**
 * `digits` less its trailing zeros. `/0+$/` retries from every zero of a run that stops short of
 * the end, which is quadratic in the thousands of digits a numeric stores.
 */
const withoutTrailingZeros = (digits: string) => {
  let end = digits.length;
  while (digits[end - 1] === "0") {
    end -= 1;
  }
  return digits.slice(0, end);
};

/** How many significant digits a decimal's text writes: outer zeros don't count. */
export const significantDigits = (text: string) => {
  const [mantissa = ""] = text.replace(/^[+-]/u, "").split(/[eE]/u);
  return withoutTrailingZeros(mantissa.replace(".", "")).replace(/^0+/u, "").length;
};

/** A decimal's exact value, `0.digits × 10^point`: its digits have no outer zeros, zero none. */
export interface Decimal {
  digits: string;
  negative: boolean;
  point: number;
}

/** No stored number's point is further from its digits: a numeric's whole digits stop here. */
const MAX_POINT = 131_072;

/**
 * The value a decimal's text writes, however it's written. Null for text that isn't a decimal, or
 * whose exponent puts its point past `MAX_POINT`: only text holds that, and no one could read its
 * zeros written out.
 */
export const parseDecimal = (text: string): Decimal | null => {
  if (!isDecimalText(text)) {
    return null;
  }
  const [mantissa = "", exponent = "0"] = text.split(/[eE]/u);
  const [whole = "", fraction = ""] = mantissa.replace(/^[+-]/u, "").split(".");
  const written = `${whole}${fraction}`;
  const unpadded = written.replace(/^0+/u, "");
  const digits = withoutTrailingZeros(unpadded);
  if (digits === "") {
    return { digits, negative: false, point: 0 };
  }
  const point = whole.length - written.length + unpadded.length + Number(exponent);
  return Math.abs(point) > MAX_POINT ? null : { digits, negative: text.startsWith("-"), point };
};

/** Whether two decimals' texts write one number; what `parseDecimal` can't read compares as text. */
export const isSameDecimal = (a: string, b: string) => {
  const [first, second] = [parseDecimal(a), parseDecimal(b)];
  return first === null || second === null
    ? a === b
    : first.digits === second.digits &&
        first.negative === second.negative &&
        first.point === second.point;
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
