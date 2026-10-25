/**
 * Value conversion at the database boundary.
 *
 * Reads: the compiler selects every column as text (`col::text`, arrays as
 * `array_to_json(col::text[])::text`) under fixed session settings (TimeZone UTC, ISO DateStyle,
 * full float precision), so normalization is a pure function of that text and the column kind —
 * independent of driver type parsers and of the server's locale settings.
 *
 * Writes: inbound JSON values are validated per column kind and turned into the text form the
 * statement casts back (`$n::text::<cast>`); arrays become array literals.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";

import type { ColumnBinding, ColumnKind } from "../adapter";
import { validationError } from "../errors";
import type { SqlParam } from "./sql";
import { arrayLiteral } from "./sql";

const INTEGER_TEXT = /^[+-]?\d+$/u;
const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
const DATE_TEXT = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const ISO_TIMESTAMP_INPUT =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[Tt ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.\d{1,9})?)?(?:[Zz]|[+-](?<offsetHour>\d{2})(?::?(?<offsetMinute>\d{2}))?)?)?$/u;
const PG_TIMESTAMP_TEXT =
  /^(?<date>\d{4}-\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:(?<sign>[+-])(?<hours>\d{2})(?::(?<minutes>\d{2}))?)?$/u;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Doubles hold every decimal of up to 15 significant digits exactly enough to round-trip. */
const MAX_EXACT_DIGITS = 15;

const isText = (value: JsonValue): value is string => typeof value === "string";
const isNumber = (value: JsonValue): value is number => typeof value === "number";
const isBoolean = (value: JsonValue): value is boolean => typeof value === "boolean";

/** True for a valid ISO calendar date `YYYY-MM-DD`. */
export const isIsoDate = (text: string) => {
  const parts = DATE_TEXT.exec(text)?.groups;
  if (!parts) {
    return false;
  }
  const { day = "", month = "", year = "" } = parts;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
};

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
    isIsoDate(parts.date ?? "") &&
    inRange(parts.hour, 23) &&
    inRange(parts.minute, 59) &&
    inRange(parts.second, 60) &&
    inRange(parts.offsetHour, 15) &&
    inRange(parts.offsetMinute, 59)
  );
};

/** True for a finite decimal number in plain or exponent notation. */
export const isNumericText = (text: string) => text.length <= 100 && DECIMAL_TEXT.test(text);

export const isUuidText = (text: string) => UUID_TEXT.test(text);

const significantDigits = (text: string) => {
  const [mantissa = ""] = text.replace(/^[+-]/u, "").split(/[eE]/u);
  return mantissa.replace(".", "").replace(/^0+/u, "").replace(/0+$/u, "").length;
};

/**
 * Numeric text → number when it converts without losing precision (safe integers; decimals with
 * ≤ 15 significant digits; any finite float), else the text itself. `NaN`/`Infinity` stay text.
 */
export const numberFromText = (text: string, cast: string): JsonValue => {
  const value = Number(text);
  if (!Number.isFinite(value) || !isNumericText(text)) {
    return text;
  }
  if (cast === "float4" || cast === "float8") {
    return value;
  }
  if (INTEGER_TEXT.test(text)) {
    return Number.isSafeInteger(value) ? value : text;
  }
  return significantDigits(text) <= MAX_EXACT_DIGITS ? value : text;
};

/**
 * Postgres timestamp text (ISO DateStyle) → ISO 8601. `timestamptz` arrives in UTC (`+00`) and
 * becomes `…Z`; `timestamp` without zone is treated as UTC wall time and also gets `Z`.
 * `infinity` and BC values are returned unchanged.
 */
export const timestampFromText = (text: string) => {
  const parts = PG_TIMESTAMP_TEXT.exec(text)?.groups;
  if (!parts) {
    return text;
  }
  const { date = "", hours = "00", minutes = "00", sign, time = "" } = parts;
  const offset =
    sign === undefined || (hours === "00" && minutes === "00") ? "Z" : `${sign}${hours}:${minutes}`;
  return `${date}T${time}${offset}`;
};

const scalarFromText = (column: ColumnBinding, text: string): JsonValue => {
  switch (column.kind) {
    case "number": {
      return numberFromText(text, column.cast);
    }
    case "boolean": {
      return text === "true" || text === "t";
    }
    case "timestamp": {
      return timestampFromText(text);
    }
    case "json": {
      return jsonValueSchema.parse(JSON.parse(text));
    }
    case "date":
    case "text":
    case "uuid":
    case "enum":
    case "other": {
      return text;
    }
    default: {
      const unknownKind: never = column.kind;
      return unknownKind;
    }
  }
};

const elementsFromJson = (column: ColumnBinding, value: JsonValue): JsonValue => {
  if (value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((element) => elementsFromJson(column, element));
  }
  return isText(value) ? scalarFromText(column, value) : value;
};

/**
 * Normalizes one selected value. `text` is the column's text form (arrays: JSON text of an array
 * of element texts) or null.
 */
export const valueFromText = (column: ColumnBinding, text: string | null): JsonValue => {
  if (text === null) {
    return null;
  }
  if (column.isArray) {
    return elementsFromJson(column, jsonValueSchema.parse(JSON.parse(text)));
  }
  return scalarFromText(column, text);
};

const describeKind: Record<ColumnKind, string> = {
  boolean: "true or false",
  date: "a date (YYYY-MM-DD)",
  enum: "one of its options",
  json: "JSON",
  number: "a number",
  other: "text",
  text: "text",
  timestamp: "an ISO 8601 date-time",
  uuid: "a UUID",
};

const invalid = (column: ColumnBinding) =>
  validationError(`"${column.column}" expects ${describeKind[column.kind]}.`, column.column);

const numberText = (value: number) =>
  Number.isInteger(value) ? BigInt(value).toString() : String(value);

const textForNumber = (column: ColumnBinding, value: JsonValue) => {
  if (isNumber(value) && Number.isFinite(value)) {
    return numberText(value);
  }
  if (isText(value) && isNumericText(value.trim())) {
    return value.trim();
  }
  throw invalid(column);
};

const textForBoolean = (column: ColumnBinding, value: JsonValue) => {
  if (isBoolean(value)) {
    return value ? "true" : "false";
  }
  if (value === "true" || value === "false") {
    return value;
  }
  throw invalid(column);
};

const textForString = (
  column: ColumnBinding,
  value: JsonValue,
  accepts: (text: string) => boolean,
) => {
  if (isText(value) && accepts(value)) {
    return value;
  }
  throw invalid(column);
};

const textForText = (column: ColumnBinding, value: JsonValue) => {
  if (isText(value)) {
    return value;
  }
  if (isNumber(value) || isBoolean(value)) {
    return String(value);
  }
  throw invalid(column);
};

const scalarToText = (column: ColumnBinding, value: JsonValue): string => {
  switch (column.kind) {
    case "text":
    case "other": {
      return textForText(column, value);
    }
    case "number": {
      return textForNumber(column, value);
    }
    case "boolean": {
      return textForBoolean(column, value);
    }
    case "date": {
      return textForString(column, value, isIsoDate);
    }
    case "timestamp": {
      return textForString(column, value, isIsoTimestamp);
    }
    case "uuid": {
      return textForString(column, value, isUuidText);
    }
    case "enum": {
      return textForString(column, value, (text) => text.length > 0);
    }
    case "json": {
      return JSON.stringify(value);
    }
    default: {
      const unknownKind: never = column.kind;
      return unknownKind;
    }
  }
};

/**
 * Converts an inbound value into the text parameter for `$n::text::<cast>` (or `<cast>[]`).
 * Throws a validation error naming the column when the value does not fit.
 */
export const valueToParam = (column: ColumnBinding, value: JsonValue): SqlParam => {
  if (value === null) {
    return null;
  }
  if (column.kind === "other" && column.cast === "text") {
    throw validationError(`"${column.column}" is read-only.`, column.column);
  }
  if (!column.isArray) {
    return scalarToText(column, value);
  }
  if (!Array.isArray(value)) {
    throw validationError(`"${column.column}" expects a list.`, column.column);
  }
  return arrayLiteral(
    value.map((element) => {
      if (Array.isArray(element)) {
        throw validationError(`"${column.column}" expects a flat list.`, column.column);
      }
      return element === null ? null : scalarToText(column, element);
    }),
  );
};
