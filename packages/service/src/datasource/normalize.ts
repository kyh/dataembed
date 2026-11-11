// Reads select every column as text under fixed session settings, so normalization is a pure
// function of that text and the column kind, independent of driver parsers and server locale.
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate, isText, jsonValueSchema } from "@repo/contract/crm/value-schema";
import {
  isIsoTimestamp,
  isNumericText,
  MAX_EXACT_DIGITS,
  parseDecimal,
} from "@repo/contract/crm/value-text";

import type { ColumnKind } from "./source";
import type { PgColumn } from "./binding";
import { validationError } from "./errors";
import type { SqlParam } from "./sql";
import { arrayLiteral } from "./sql";
import { isWritableColumn } from "./type-map";

const INTEGER_TEXT = /^[+-]?\d+$/u;
const PG_TIMESTAMP_TEXT =
  /^(?<date>\d{4}-\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2}(?:\.\d+)?)(?:(?<sign>[+-])(?<hours>\d{2})(?::(?<minutes>\d{2}))?)?$/u;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const isNumber = (value: JsonValue): value is number => typeof value === "number";
const isBoolean = (value: JsonValue): value is boolean => typeof value === "boolean";

export const isUuidText = (text: string) => UUID_TEXT.test(text);

/** Only when it converts without losing precision; `NaN` and `Infinity` stay text. */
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
  return (parseDecimal(text)?.digits.length ?? Infinity) <= MAX_EXACT_DIGITS ? value : text;
};

/** `timestamp` without zone is taken as UTC wall time; `infinity` and BC values pass unchanged. */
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

const scalarFromText = (column: PgColumn, text: string): JsonValue => {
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

const elementsFromJson = (column: PgColumn, value: JsonValue): JsonValue => {
  if (value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((element) => elementsFromJson(column, element));
  }
  return isText(value) ? scalarFromText(column, value) : value;
};

export const valueFromText = (column: PgColumn, text: string | null): JsonValue => {
  if (text === null) {
    return null;
  }
  if (column.isArray) {
    return elementsFromJson(column, jsonValueSchema.parse(JSON.parse(text)));
  }
  return scalarFromText(column, text);
};

/** What a column of each kind takes as text, in a filter or a write, and how a refusal says so. */
export const KIND_TEXT: Record<
  ColumnKind,
  { accepts?: (text: string) => boolean; expected: string }
> = {
  boolean: { accepts: (text) => text === "true" || text === "false", expected: "true or false" },
  date: { accepts: isCalendarDate, expected: "a date (YYYY-MM-DD)" },
  enum: { accepts: (text) => text.length > 0, expected: "one of its options" },
  json: { expected: "JSON" },
  number: { accepts: isNumericText, expected: "a number" },
  other: { expected: "text" },
  text: { expected: "text" },
  timestamp: { accepts: isIsoTimestamp, expected: "an ISO 8601 date-time" },
  uuid: { accepts: isUuidText, expected: "a UUID" },
};

const invalid = (column: PgColumn) =>
  validationError(`"${column.column}" expects ${KIND_TEXT[column.kind].expected}.`, column.column);

const numberText = (value: number) =>
  Number.isInteger(value) ? BigInt(value).toString() : String(value);

const textForNumber = (column: PgColumn, value: JsonValue) => {
  if (isNumber(value) && Number.isFinite(value)) {
    return numberText(value);
  }
  if (isText(value) && isNumericText(value.trim())) {
    return value.trim();
  }
  throw invalid(column);
};

const textForBoolean = (column: PgColumn, value: JsonValue) => {
  if (isBoolean(value)) {
    return value ? "true" : "false";
  }
  if (value === "true" || value === "false") {
    return value;
  }
  throw invalid(column);
};

const textForString = (column: PgColumn, value: JsonValue) => {
  if (isText(value) && KIND_TEXT[column.kind].accepts?.(value) !== false) {
    return value;
  }
  throw invalid(column);
};

const textForText = (column: PgColumn, value: JsonValue) => {
  if (isText(value)) {
    return value;
  }
  if (isNumber(value) || isBoolean(value)) {
    return String(value);
  }
  throw invalid(column);
};

const scalarToText = (column: PgColumn, value: JsonValue): string => {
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
    case "date":
    case "timestamp":
    case "uuid":
    case "enum": {
      return textForString(column, value);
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

export const valueToParam = (column: PgColumn, value: JsonValue): SqlParam => {
  if (value === null) {
    return null;
  }
  if (!isWritableColumn(column)) {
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
