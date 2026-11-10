import type { JsonValue } from "@repo/contract/crm/value-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import {
  isDecimalText,
  isSameDecimal,
  isUrlOrDomain,
  jsonFromText,
  parseDecimal,
  sameJson,
  webLink,
} from "@repo/contract/crm/value-text";

import type { CellOpts, CellSelectOption, CellValue, CellVariant } from "./data-grid-types";

const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u;
const TIME_OF_DAY_PATTERN = /^(?<hours>\d{2}):(?<minutes>\d{2})(?::\d{2}(?:\.\d+)?)?$/u;
const TSV_SPECIAL_PATTERN = /[\t\n\r]/u;
const TRAILING_CR_PATTERN = /\r$/u;

const TRUTHY_BOOLEANS = new Set(["true", "1", "yes", "checked"]);
const VALID_BOOLEANS = new Set([...TRUTHY_BOOLEANS, "false", "0", "no", "unchecked"]);

const isJsonArray = (value: CellValue): value is JsonValue[] => Array.isArray(value);

const isTextValue = (value: CellValue): value is string => typeof value === "string";

const isNumberValue = (value: CellValue): value is number => typeof value === "number";

const isBooleanValue = (value: CellValue): value is boolean => typeof value === "boolean";

export const toJsonValue = (value: CellValue): JsonValue => value ?? null;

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

/** A number cell's value: a number, or the decimal text of one a double would change. */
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
  return isSameDecimal(text, String(parsed)) ? parsed : text;
};

/** Whether two number cell values are one number, written as a double or as text. */
export const getIsSameNumberCellValue = (
  a: NumberCellValue | null,
  b: NumberCellValue | null,
): boolean => (a === null || b === null ? a === b : isSameDecimal(String(a), String(b)));

/** Whether `next` leaves a cell as it is: in a number cell, a number however it reads back. */
export const getIsSameCellValue = (
  current: CellValue,
  next: CellValue,
  variant?: CellVariant,
): boolean => {
  if (sameJson(toJsonValue(current), toJsonValue(next))) {
    return true;
  }
  if (variant !== "number") {
    return false;
  }
  const [a, b] = [getNumberCellValue(current), getNumberCellValue(next)];
  return a !== null && b !== null && getIsSameNumberCellValue(a, b);
};

/** Steps this close to a whole number count as whole (`0.3 / 0.1` is `2.9999999999999996`). */
const STEP_TOLERANCE = 1e-9;

/**
 * Typed or pasted text as a number cell's value: null for text that isn't a number, or for a
 * number the cell doesn't take (below its `min`, above its `max`, off its `step` from `min`). A
 * cell's limits are doubles, so one with any refuses what only text holds: it would pass as the
 * double it rounds to, and the text is what would be saved.
 */
export const parseNumberCellText = (
  text: string,
  { max, min, step }: { max?: number; min?: number; step?: number } = {},
): NumberCellValue | null => {
  const value = getNumberCellValue(text);
  if (value === null || (max === undefined && min === undefined && step === undefined)) {
    return value;
  }
  if (!isNumberValue(value)) {
    return null;
  }
  if ((min !== undefined && value < min) || (max !== undefined && value > max)) {
    return null;
  }
  if (step !== undefined && step > 0) {
    const steps = (value - (min ?? 0)) / step;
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

const optionIndexes = new WeakMap<
  readonly CellSelectOption[],
  ReadonlyMap<string, CellSelectOption>
>();

/**
 * A select column's options by value. Built once per options array (column-level and stable in
 * `columnDef.meta`), so every cell of the column shares it.
 */
export const getOptionIndex = (
  options: readonly CellSelectOption[],
): ReadonlyMap<string, CellSelectOption> => {
  const cached = optionIndexes.get(options);
  if (cached) {
    return cached;
  }
  const index = new Map(options.map((option) => [option.value, option]));
  optionIndexes.set(options, index);
  return index;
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

export const getEmptyCellValue = (variant?: CellVariant): JsonValue => {
  switch (variant) {
    case "checkbox": {
      return false;
    }
    case "multi-select": {
      return [];
    }
    case "date":
    case "long-text":
    case "number":
    case "select":
    case "short-text":
    case "url":
    case undefined: {
      return null;
    }
    default: {
      return variant satisfies never;
    }
  }
};

/** How far a percent moves a number's point. */
const PERCENT_POINT = 2;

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

/** `digits` as `options` group them, in the locale's numerals: at any length, through `BigInt`. */
const writtenDigits = (
  digits: string,
  locale: string | undefined,
  options: Intl.NumberFormatOptions,
) =>
  numberFormat(locale, { ...options, maximumFractionDigits: 0, minimumFractionDigits: 0 })
    .formatToParts(BigInt(digits))
    .flatMap(({ type, value }) => (type === "integer" || type === "group" ? [value] : []))
    .join("");

/**
 * A number cell's text, and the app's one number format: `formatOptions` (a currency, say) or
 * plain grouped numbers, in `locale` (the viewer's when omitted). It shows the digits stored, a
 * double's being `String(n)`'s, however many: a format's decimals are a floor, never a cap.
 *
 * `Intl` reads decimal text exactly only inside a double's range and to 100 decimals, and a percent
 * scales the double. So it only frames the number (sign, currency, separator), and its digits go
 * in by `writtenDigits`.
 */
export const formatNumberCellValue = (
  value: NumberCellValue | null,
  formatOptions: Intl.NumberFormatOptions = {},
  locale?: string,
): string => {
  if (value === null) {
    return "";
  }
  const text = String(value);
  const decimal = parseDecimal(text);
  if (decimal === null) {
    return text;
  }
  const { minimumFractionDigits = 0, style } = numberFormat(
    locale,
    formatOptions,
  ).resolvedOptions();
  const percent = style === "percent";
  const { digits, negative } = decimal;
  const point = decimal.point + (percent ? PERCENT_POINT : 0);
  const split = Math.max(point, 0);
  const whole = digits.slice(0, split).padEnd(point, "0");
  const fraction = `${"0".repeat(split - point)}${digits.slice(split)}`.padEnd(
    minimumFractionDigits,
    "0",
  );
  const plain: Intl.NumberFormatOptions = { ...formatOptions, style: "decimal" };
  // A locale can group money unlike plain numbers (de-AT), and a percent scales what it's given.
  const wholeDigits = writtenDigits(whole, locale, percent ? plain : formatOptions);
  // The leading 1 carries the fraction's leading zeros through `BigInt`.
  const [, ...fractionDigits] = writtenDigits(`1${fraction}`, locale, {
    ...plain,
    useGrouping: false,
  });
  return numberFormat(locale, {
    ...formatOptions,
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  })
    .formatToParts(negative ? -1 : 1)
    .map((part) => {
      switch (part.type) {
        case "integer": {
          return wholeDigits;
        }
        case "fraction": {
          return fractionDigits.join("");
        }
        case "decimal": {
          return fraction === "" ? "" : part.value;
        }
        default: {
          return part.value;
        }
      }
    })
    .join("");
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
    // Not `new Date(year, …)`: it reads years 0–99 as 19xx.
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
// Built on first use, so a server render never resolves a viewer locale, then kept: an options
// object passed to toLocaleString builds a new formatter on every call, and every date cell calls.
let dateFormat: Intl.DateTimeFormat | undefined;
let dateTimeFormat: Intl.DateTimeFormat | undefined;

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
  if (options?.withTime && !isDay) {
    dateTimeFormat ??= new Intl.DateTimeFormat(undefined, DATE_TIME_FORMAT);
    return dateTimeFormat.format(date);
  }
  dateFormat ??= new Intl.DateTimeFormat(undefined, DATE_FORMAT);
  return dateFormat.format(date);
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
  // Not `new Date(year, …)`: it reads years 0–99 as 19xx.
  const combined = new Date(day);
  combined.setHours(
    source?.getHours() ?? typed?.hours ?? 0,
    source?.getMinutes() ?? typed?.minutes ?? 0,
    source?.getSeconds() ?? 0,
    source?.getMilliseconds() ?? 0,
  );
  return combined;
};

/**
 * What a date-time editor would write: the picked `day` (or, with none picked, the current day
 * or else today, once the time changed) at the editor's time, as an ISO instant. Null when that
 * is the stored instant, compared by time since the stored text may be spelled differently.
 */
export const getTimestampDraft = ({
  current,
  day,
  initialTime,
  now,
  time,
}: {
  current: Date | null;
  day: Date | null;
  initialTime: string;
  now: Date;
  time: string;
}): string | null => {
  const target = day ?? (time === initialTime ? null : (current ?? now));
  if (!target) {
    return null;
  }
  const next = combineDateAndTime({ current, day: target, time });
  return next.getTime() === current?.getTime() ? null : next.toISOString();
};

/** Cell text for the clipboard. Multi-select values copy as JSON so they paste back intact. */
export const serializeCellValue = (value: CellValue, variant: CellVariant | undefined): string => {
  switch (variant) {
    case "multi-select": {
      return isJsonArray(value) && value.length > 0 ? JSON.stringify(value) : "";
    }
    case "checkbox":
    case "date":
    case "long-text":
    case "number":
    case "select":
    case "short-text":
    case "url":
    case undefined: {
      return getTextCellValue(value);
    }
    default: {
      return variant satisfies never;
    }
  }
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

const parseMultiSelectText = (text: string): string[] => {
  const parsed = text.startsWith("[") ? jsonFromText(text) : undefined;
  if (isJsonArray(parsed)) {
    return getOptionsCellValue(parsed);
  }
  return text === "" ? [] : text.split(",").map((item) => item.trim());
};

/** Text pasted into a text cell, with values copied from typed cells made readable. */
const parseTextValue = (text: string): string => {
  const parsed = text.startsWith("[") ? jsonFromText(text) : undefined;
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
  const trimmed = text.trim();
  return isUrlOrDomain(trimmed) && webLink(trimmed)?.kind === "link" ? { value: text } : null;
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
    case "long-text":
    case "short-text":
    case undefined: {
      return { value: text === "" ? null : parseTextValue(text) };
    }
    default: {
      return cellOpts satisfies never;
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
