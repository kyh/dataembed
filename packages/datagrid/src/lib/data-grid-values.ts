import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import {
  fractionDigits,
  isDecimalText,
  isNumericText,
  MAX_EXACT_DIGITS,
  significantDigits,
} from "@repo/contract/crm/value-text";

import type { CellOpts, CellSelectOption, CellValue, CellVariant } from "./data-grid-types";

/**
 * Pure value logic for grid cells: reading a raw JSON value as each variant's working value,
 * serializing cells for the clipboard and parsing pasted text back. Dates travel as
 * `YYYY-MM-DD` strings (timestamps as ISO strings), matching how record values are normalized.
 */

const DOMAIN_PATTERN = /^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/iu;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u;
const TIME_OF_DAY_PATTERN = /^(?<hours>\d{2}):(?<minutes>\d{2})(?::\d{2}(?:\.\d+)?)?$/u;
const UNSAFE_PROTOCOL_PATTERN = /^(?:javascript|data|vbscript|file):/iu;
const TSV_SPECIAL_PATTERN = /[\t\n\r]/u;
const TRAILING_CR_PATTERN = /\r$/u;

const TRUTHY_BOOLEANS = new Set(["true", "1", "yes", "checked"]);
const VALID_BOOLEANS = new Set([...TRUTHY_BOOLEANS, "false", "0", "no", "unchecked"]);

const isJsonArray = (value: CellValue): value is JsonValue[] => Array.isArray(value);

const isTextValue = (value: CellValue): value is string => typeof value === "string";

const isNumberValue = (value: CellValue): value is number => typeof value === "number";

const isBooleanValue = (value: CellValue): value is boolean => typeof value === "boolean";

/** Normalizes a read value for writing: a missing value is `null`. */
export const toJsonValue = (value: CellValue): JsonValue => value ?? null;

/** Structural equality for JSON values (key order matters, which is fine for cell values). */
export const getIsSameJsonValue = (a: CellValue, b: CellValue): boolean =>
  a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Any cell value as plain text. */
export const getTextCellValue = (value: CellValue): string => {
  if (value === null || value === undefined) {
    return "";
  }
  if (isTextValue(value)) {
    return value;
  }
  if (isNumberValue(value) || isBooleanValue(value)) {
    return String(value);
  }
  return JSON.stringify(value);
};

/** A number cell's value: a number, or the decimal text of one a double would round. */
export type NumberCellValue = number | `${number}`;

export const getNumberCellValue = (value: CellValue): NumberCellValue | null => {
  if (isNumberValue(value)) {
    return Number.isFinite(value) ? value : null;
  }
  const text = isTextValue(value) ? value.trim() : "";
  if (!isDecimalText(text)) {
    return null;
  }
  const parsed = Number(text);
  return isNumericText(text) &&
    Number.isFinite(parsed) &&
    significantDigits(text) <= MAX_EXACT_DIGITS
    ? parsed
    : text;
};

/** Whether two number cell values are one number: a float's digits read back as decimal text. */
export const getIsSameNumberCellValue = (
  a: NumberCellValue | null,
  b: NumberCellValue | null,
): boolean => String(a) === String(b);

/** Steps this close to a whole number count as whole (`0.3 / 0.1` is `2.9999999999999996`). */
const STEP_TOLERANCE = 1e-9;

/**
 * Typed or pasted text as a number cell's value: null for text that isn't a number, or for a
 * number the cell doesn't take (below its `min`, above its `max`, off its `step` from `min`).
 */
export const parseNumberCellText = (
  text: string,
  { max, min, step }: { max?: number; min?: number; step?: number } = {},
): NumberCellValue | null => {
  const value = getNumberCellValue(text);
  if (value === null) {
    return null;
  }
  const amount = Number(value);
  if ((min !== undefined && amount < min) || (max !== undefined && amount > max)) {
    return null;
  }
  if (step !== undefined && step > 0) {
    const steps = (amount - (min ?? 0)) / step;
    if (Math.abs(steps - Math.round(steps)) > STEP_TOLERANCE) {
      return null;
    }
  }
  return value;
};

export const getBooleanCellValue = (value: CellValue): boolean => {
  if (isBooleanValue(value)) {
    return value;
  }
  if (isTextValue(value)) {
    return TRUTHY_BOOLEANS.has(value.toLowerCase());
  }
  return value === 1;
};

export const getOptionCellValue = (value: CellValue): string | null => {
  if (isTextValue(value)) {
    return value === "" ? null : value;
  }
  return isNumberValue(value) ? String(value) : null;
};

export const getOptionsCellValue = (value: CellValue): string[] =>
  isJsonArray(value)
    ? value.flatMap((item) => {
        if (isTextValue(item)) {
          return [item];
        }
        return isNumberValue(item) ? [String(item)] : [];
      })
    : [];

/** The value a cleared cell holds. */
export const getEmptyCellValue = (variant?: CellVariant): JsonValue => {
  if (variant === "checkbox") {
    return false;
  }
  if (variant === "multi-select") {
    return [];
  }
  return null;
};

/** Plain numbers: grouped, a float's noise cut at 6 decimals ("4,242.5"). */
const NUMBER_FORMAT: Intl.NumberFormatOptions = { maximumFractionDigits: 6 };

/** The most decimals `Intl.NumberFormat` takes: it throws past this. */
const MAX_FORMAT_DECIMALS = 100;

/** Formatters by locale and options: building one costs far more than formatting with it. */
const numberFormats = new Map<string, Intl.NumberFormat>();

const numberFormat = (locale: string | undefined, options: Intl.NumberFormatOptions) => {
  const key = JSON.stringify([locale, options]);
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, format);
  }
  return format;
};

/**
 * A number cell's text, and the app's one number format: `formatOptions` (a currency, say) or
 * plain grouped numbers, in `locale` (the viewer's when omitted). A stored number keeps every
 * digit, past the format's own decimals; one no format can write shows as it is. `Intl` reads
 * decimal text exactly, but only inside a double's range: past it the text would read `∞`.
 */
export const formatNumberCellValue = (
  value: NumberCellValue | null,
  formatOptions: Intl.NumberFormatOptions = NUMBER_FORMAT,
  locale?: string,
): string => {
  if (value === null) {
    return "";
  }
  const format = numberFormat(locale, formatOptions);
  const text = String(value);
  // Past 15 digits a double is a float's noise: the reader sends a decimal that long as text.
  if (isNumberValue(value) && significantDigits(text) > MAX_EXACT_DIGITS) {
    return format.format(value);
  }
  const decimals = fractionDigits(text);
  if (decimals > MAX_FORMAT_DECIMALS || !Number.isFinite(Number(value))) {
    return text;
  }
  const { maximumFractionDigits = 0 } = format.resolvedOptions();
  return decimals > maximumFractionDigits
    ? numberFormat(locale, { ...formatOptions, maximumFractionDigits: decimals }).format(value)
    : format.format(value);
};

/** A local calendar day as `YYYY-MM-DD`, the year in 4 digits as `parseLocalDate` reads it. */
export const formatDateToString = (date: Date): string => {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/**
 * Reads a cell value as a local calendar date. `YYYY-MM-DD` is taken literally (no time zone
 * shift); ISO timestamps are converted to the viewer's local date.
 */
export const parseLocalDate = (value: CellValue): Date | null => {
  if (!isTextValue(value) || value === "") {
    return null;
  }
  if (isCalendarDate(value)) {
    const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
    // Set on a Date rather than built with `new Date(year, …)`, which reads years 0–99 as 19xx.
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(0, 0, 0, 0);
    return date;
  }
  if (!ISO_TIMESTAMP_PATTERN.test(value)) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** Numeric dates with a 4-digit year in the viewer's locale: "10/25/2026" in en-US. */
const DATE_FORMAT: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "numeric",
  year: "numeric",
};
/** `DATE_FORMAT` plus the time of day: "10/25/2026, 8:44 AM" in en-US. */
const DATE_TIME_FORMAT: Intl.DateTimeFormatOptions = {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "numeric",
  year: "numeric",
};

/**
 * A date cell's text, and the app's one display format for dates and times. With `withTime`, an
 * ISO instant shows the viewer's local date and time; a bare `YYYY-MM-DD` (which has no time)
 * shows just the date either way. Years always have 4 digits.
 */
export const formatDateForDisplay = (
  value: CellValue,
  options?: { withTime?: boolean },
): string => {
  const date = parseLocalDate(value);
  if (!date) {
    return isTextValue(value) ? value : "";
  }
  const isDay = isTextValue(value) && isCalendarDate(value);
  return options?.withTime && !isDay
    ? date.toLocaleString(undefined, DATE_TIME_FORMAT)
    : date.toLocaleDateString(undefined, DATE_FORMAT);
};

const PINNED_DATE_FORMAT = new Intl.DateTimeFormat("en-US", { timeZone: "UTC" });
const PINNED_DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

/**
 * A date as the same text for every viewer ("10/25/2026"): en-US in UTC, so the server's render
 * and the hydrating browser's agree. For text that mustn't depend on the viewer (an API key's
 * expiry, or what the server shows until the viewer's local date replaces it); record values use
 * `formatDateForDisplay`.
 */
export const formatPinnedDate = (value: Date | string | number): string =>
  PINNED_DATE_FORMAT.format(new Date(value));

/** A date and time pinned like `formatPinnedDate`, naming its zone: "Oct 25, 2026, 3:04 PM UTC". */
export const formatPinnedDateTime = (value: Date | string | number): string =>
  `${PINNED_DATE_TIME_FORMAT.format(new Date(value))} UTC`;

/** A date's local time of day as a time input's value (`HH:mm`). */
export const formatTimeOfDay = (date: Date): string =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;

const parseTimeOfDay = (time: string): { hours: number; minutes: number } | null => {
  const parts = TIME_OF_DAY_PATTERN.exec(time)?.groups;
  if (!parts) {
    return null;
  }
  const [hours, minutes] = [Number(parts.hours), Number(parts.minutes)];
  return hours < 24 && minutes < 60 ? { hours, minutes } : null;
};

/**
 * The instant a date-time editor commits: the calendar `day` at the time typed in its time
 * input (`HH:mm`). A time left as it was (or cleared) keeps `current`'s exact time of day,
 * seconds included, so picking another day only moves the day; with no current value an empty
 * time means local midnight.
 */
export const combineDateAndTime = ({
  current,
  day,
  time,
}: {
  current: Date | null;
  day: Date;
  time: string;
}): Date => {
  const typed = parseTimeOfDay(time);
  const source =
    current !== null && (typed === null || time === formatTimeOfDay(current)) ? current : null;
  // Set on a copy of `day` rather than built with `new Date(year, …)`, which reads years 0–99
  // as 19xx.
  const combined = new Date(day);
  combined.setHours(
    source?.getHours() ?? typed?.hours ?? 0,
    source?.getMinutes() ?? typed?.minutes ?? 0,
    source?.getSeconds() ?? 0,
    source?.getMilliseconds() ?? 0,
  );
  return combined;
};

/** A safe `href` for a URL cell, or `""` for empty and dangerous (javascript:, data:, …) URLs. */
export const getUrlHref = (url: string): string => {
  const trimmed = url.trim();
  if (trimmed === "" || UNSAFE_PROTOCOL_PATTERN.test(trimmed)) {
    return "";
  }
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  return `https://${trimmed}`;
};

/** Cell text for the clipboard. Multi-select values copy as JSON so they paste back intact. */
export const serializeCellValue = (value: CellValue, variant: CellVariant | undefined): string => {
  if (variant === "multi-select") {
    return isJsonArray(value) && value.length > 0 ? JSON.stringify(value) : "";
  }
  return getTextCellValue(value);
};

export const quoteTsvField = (field: string): string =>
  TSV_SPECIAL_PATTERN.test(field) || field.startsWith('"')
    ? `"${field.replaceAll('"', '""')}"`
    : field;

const matchSelectOption = (text: string, options: CellSelectOption[]): string | undefined => {
  const lower = text.toLowerCase();
  return options.find(
    (option) =>
      option.value === text ||
      option.value.toLowerCase() === lower ||
      option.label.toLowerCase() === lower,
  )?.value;
};

const parseJsonText = (text: string): JsonValue | undefined => {
  try {
    // SAFETY: JSON.parse only ever produces JSON values.
    return JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
};

const parseMultiSelectText = (text: string): string[] => {
  const parsed = text.startsWith("[") ? parseJsonText(text) : undefined;
  if (isJsonArray(parsed)) {
    return getOptionsCellValue(parsed);
  }
  return text === "" ? [] : text.split(",").map((item) => item.trim());
};

/** Text pasted into a text cell, with values copied from typed cells made readable. */
const parseTextValue = (text: string): string => {
  const parsed = text.startsWith("[") ? parseJsonText(text) : undefined;
  if (isJsonArray(parsed) && parsed.every(isTextValue)) {
    return parsed.join(", ");
  }
  return text;
};

type PastedValue = { value: JsonValue } | null;

const parsePastedNumber = (
  text: string,
  cellOpts: Extract<CellOpts, { variant: "number" }>,
): PastedValue => {
  if (text === "") {
    return { value: null };
  }
  const parsed = parseNumberCellText(text, cellOpts);
  return parsed === null ? null : { value: parsed };
};

const parsePastedBoolean = (text: string): PastedValue => {
  if (text === "") {
    return { value: false };
  }
  const lower = text.toLowerCase();
  return VALID_BOOLEANS.has(lower) ? { value: TRUTHY_BOOLEANS.has(lower) } : null;
};

/**
 * A pasted date. Calendar dates write `YYYY-MM-DD`; with `withTime` the value is a full ISO
 * instant, and a bare `YYYY-MM-DD` means local midnight that day.
 */
const parsePastedDate = (text: string, withTime: boolean | undefined): PastedValue => {
  if (text === "") {
    return { value: null };
  }
  const date = parseLocalDate(text) ?? new Date(text);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return { value: withTime ? date.toISOString() : formatDateToString(date) };
};

const parsePastedOption = (text: string, options: CellSelectOption[]): PastedValue => {
  if (text === "") {
    return { value: null };
  }
  const matched = matchSelectOption(text, options);
  return matched === undefined ? null : { value: matched };
};

const parsePastedOptions = (text: string, options: CellSelectOption[]): PastedValue => {
  const values = parseMultiSelectText(text);
  const matched = values.flatMap((item) => {
    const option = matchSelectOption(item, options);
    return option === undefined ? [] : [option];
  });
  return values.length > 0 && matched.length === 0 ? null : { value: matched };
};

const parsePastedUrl = (text: string): PastedValue => {
  if (text === "") {
    return { value: null };
  }
  if (text.startsWith("[") || text.startsWith("{")) {
    return null;
  }
  return URL.canParse(text) || DOMAIN_PATTERN.test(text) ? { value: text } : null;
};

/**
 * Parses clipboard text for a core cell variant. Returns `null` when the text is not a valid
 * value for the cell (the paste skips it), otherwise the value to write.
 */
export const parsePastedCellValue = (text: string, cellOpts?: CellOpts): PastedValue => {
  switch (cellOpts?.variant) {
    case "number": {
      return parsePastedNumber(text, cellOpts);
    }
    case "checkbox": {
      return parsePastedBoolean(text);
    }
    case "date": {
      return parsePastedDate(text, cellOpts.withTime);
    }
    case "select": {
      return parsePastedOption(text, cellOpts.options);
    }
    case "multi-select": {
      return parsePastedOptions(text, cellOpts.options);
    }
    case "url": {
      return parsePastedUrl(text);
    }
    default: {
      return { value: text === "" ? null : parseTextValue(text) };
    }
  }
};

const countTabs = (line: string): number => line.split("\t").length - 1;

const pushRow = (rows: string[][], row: string[]) => {
  if (row.length > 1 || row.some((field) => field.length > 0)) {
    rows.push(row);
  }
};

/** Parses quoted TSV (the format spreadsheets put on the clipboard for multi-line cells). */
const parseQuotedTsv = (text: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        index += 2;
        continue;
      }
      if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      index += 1;
      continue;
    }
    if (char === '"' && field === "") {
      inQuotes = true;
      index += 1;
    } else if (char === "\t") {
      row.push(field);
      field = "";
      index += 1;
    } else if (char === "\n" || (char === "\r" && next === "\n")) {
      row.push(field);
      pushRow(rows, row);
      row = [];
      field = "";
      index += char === "\r" ? 2 : 1;
    } else {
      field += char;
      index += 1;
    }
  }

  row.push(field);
  pushRow(rows, row);
  return rows;
};

/**
 * Parses tab-separated clipboard text into rows of fields. Unquoted multi-line values are
 * re-joined when a line has fewer tabs than the widest row; lines that never add up to a full
 * row are dropped.
 */
export const parseTsv = (text: string, fallbackColumnCount: number): string[][] => {
  if (text.startsWith('"') || text.includes('\t"')) {
    return parseQuotedTsv(text);
  }

  const lines = text.split("\n").map((line) => line.replace(TRAILING_CR_PATTERN, ""));
  const maxTabCount = Math.max(0, ...lines.map(countTabs));
  const columnCount = maxTabCount > 0 ? maxTabCount + 1 : fallbackColumnCount;
  if (columnCount <= 0) {
    return [];
  }

  const expectedTabCount = columnCount - 1;
  const rows: string[][] = [];
  let buffer = "";
  let bufferTabCount = 0;

  for (const line of lines) {
    const tabCount = countTabs(line);
    if (tabCount === expectedTabCount) {
      buffer = "";
      bufferTabCount = 0;
      rows.push(line.split("\t"));
      continue;
    }
    buffer = buffer ? `${buffer}\n${line}` : line;
    bufferTabCount += tabCount;
    if (bufferTabCount === expectedTabCount) {
      rows.push(buffer.split("\t"));
      buffer = "";
      bufferTabCount = 0;
    }
  }

  return rows.length > 0
    ? rows
    : lines.filter((line) => line.length > 0).map((line) => line.split("\t"));
};
