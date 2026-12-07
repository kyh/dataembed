import { z } from "zod";

import type { JsonValue } from "../value/value-schema.ts";
import { isCalendarDate, isJsonObject, isText } from "../value/value-schema.ts";

export const filterNameSchema = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]{0,39}$/u, "Expected camelCase, at most 40 characters")
  .describe('The filter\'s name: inputs read its value with { "$filter": "<name>" }');

const PERIOD_PRESETS = [
  "7d",
  "14d",
  "30d",
  "90d",
  "6m",
  "12m",
  "mtd",
  "qtd",
  "ytd",
  "all",
] as const;

export const periodPresetSchema = z.enum(PERIOD_PRESETS);

export type PeriodPreset = z.infer<typeof periodPresetSchema>;

const PERIOD_PRESET_LABELS: Readonly<Record<PeriodPreset, string>> = {
  "12m": "Last 12 months",
  "14d": "Last 14 days",
  "30d": "Last 30 days",
  "6m": "Last 6 months",
  "7d": "Last 7 days",
  "90d": "Last 90 days",
  all: "All time",
  mtd: "Month to date",
  qtd: "Quarter to date",
  ytd: "Year to date",
};

const PERIOD_PARTS = ["start", "end", "previousStart", "previousEnd"] as const;

const periodPartSchema = z.enum(PERIOD_PARTS);

export type PeriodPart = z.infer<typeof periodPartSchema>;

const filterRefSchema = z
  .strictObject({
    $filter: filterNameSchema,
    at: periodPartSchema
      .optional()
      .describe(
        "For a periodFilter, which date it stands for (YYYY-MM-DD, both ends inclusive): start, end, or previousStart and previousEnd, the same span just before",
      ),
  })
  .describe("A filter's value as the viewer set it");

export type FilterRef = z.infer<typeof filterRefSchema>;

export interface DateRange {
  from: string;
  to: string;
}

export type PeriodRange = PeriodPreset | DateRange;

export type SpecFilterValue =
  | { compare: boolean; kind: "period"; range: PeriodRange }
  | { kind: "select"; value: string | readonly string[] | null };

/** The viewer's choice in each filter of a spec, by name. */
export type SpecFilterValues = ReadonlyMap<string, SpecFilterValue>;

export const NO_FILTER_VALUES: SpecFilterValues = new Map();

const isChoiceList = (choice: string | readonly string[]): choice is readonly string[] =>
  Array.isArray(choice);

export const isDateRange = (range: PeriodRange): range is DateRange => typeof range === "object";

const DAY_MS = 86_400_000;

const dateOf = (text: string) => new Date(`${text}T00:00:00Z`);

const textOf = (date: Date) => date.toISOString().slice(0, 10);

const addDays = (text: string, days: number) =>
  textOf(new Date(dateOf(text).getTime() + days * DAY_MS));

const daysInMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

const addMonths = (text: string, months: number) => {
  const date = dateOf(text);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));

  const day = Math.min(
    date.getUTCDate(),
    daysInMonth(target.getUTCFullYear(), target.getUTCMonth()),
  );

  return textOf(new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day)));
};

const spanDays = (range: DateRange) =>
  Math.round((dateOf(range.to).getTime() - dateOf(range.from).getTime()) / DAY_MS) + 1;

const daysBefore = (range: DateRange) => {
  const days = spanDays(range);

  return { from: addDays(range.from, -days), to: addDays(range.from, -1) } satisfies DateRange;
};

const toDate = (start: string, end: string, months: number) => ({
  current: { from: start, to: end },
  previous: { from: addMonths(start, -months), to: addMonths(end, -months) },
});

const lastDays = (today: string, days: number) => {
  const current = { from: addDays(today, 1 - days), to: today };

  return { current, previous: daysBefore(current) };
};

const lastMonths = (today: string, months: number) => {
  const back = addMonths(today, -months);

  return {
    current: { from: addDays(back, 1), to: today },
    previous: { from: addDays(addMonths(today, -2 * months), 1), to: back },
  };
};

const startOfMonths = (today: string, size: number) => {
  const date = dateOf(today);
  const month = date.getUTCMonth() - (date.getUTCMonth() % size);

  return textOf(new Date(Date.UTC(date.getUTCFullYear(), month, 1)));
};

/**
 * The dates a period covers on `today` (YYYY-MM-DD, the viewer's), both ends inclusive, and the
 * same span just before it. Null for all time: it has no bounds.
 */
export const periodBoundsOf = (range: PeriodRange, today: string) => {
  if (isDateRange(range)) {
    return { current: range, previous: daysBefore(range) };
  }

  switch (range) {
    case "7d": {
      return lastDays(today, 7);
    }

    case "14d": {
      return lastDays(today, 14);
    }

    case "30d": {
      return lastDays(today, 30);
    }

    case "90d": {
      return lastDays(today, 90);
    }

    case "6m": {
      return lastMonths(today, 6);
    }

    case "12m": {
      return lastMonths(today, 12);
    }

    case "mtd": {
      return toDate(startOfMonths(today, 1), today, 1);
    }

    case "qtd": {
      return toDate(startOfMonths(today, 3), today, 3);
    }

    case "ytd": {
      return toDate(startOfMonths(today, 12), today, 12);
    }

    case "all": {
      return null;
    }

    default: {
      return range satisfies never;
    }
  }
};

type PeriodBounds = NonNullable<ReturnType<typeof periodBoundsOf>>;

/** A custom range as the viewer typed it, if it is one: two dates, the first not after the second. */
export const dateRangeOf = (from: string, to: string) =>
  isCalendarDate(from) && isCalendarDate(to) && from <= to
    ? ({ from, to } satisfies DateRange)
    : null;

export const filterRefOf = (value: JsonValue) => {
  if (!isJsonObject(value) || value.$filter === undefined || !isText(value.$filter)) {
    return null;
  }

  const keys = Object.keys(value);
  const { at } = value;

  if (keys.length === 1) {
    return { $filter: value.$filter } satisfies FilterRef;
  }

  const part = PERIOD_PARTS.find((candidate) => candidate === at);

  return keys.length === 2 && part !== undefined
    ? ({ $filter: value.$filter, at: part } satisfies FilterRef)
    : null;
};

const isPreviousPart = (part: PeriodPart | undefined) =>
  part === "previousStart" || part === "previousEnd";

type FilterRefValue =
  | { kind: "missing" }
  | { kind: "off" }
  | { kind: "unset" }
  | { kind: "value"; value: JsonValue };

const UNSET: FilterRefValue = { kind: "unset" };

const PART_OF: Readonly<Record<PeriodPart, (bounds: PeriodBounds) => string>> = {
  end: (bounds) => bounds.current.to,
  previousEnd: (bounds) => bounds.previous.to,
  previousStart: (bounds) => bounds.previous.from,
  start: (bounds) => bounds.current.from,
};

export const filterRefValueOf = (ref: FilterRef, values: SpecFilterValues, today: string) => {
  const value = values.get(ref.$filter);

  if (value === undefined) {
    return { kind: "missing" } satisfies FilterRefValue;
  }

  if (value.kind === "select") {
    if (value.value === null || (isChoiceList(value.value) && value.value.length === 0)) {
      return UNSET;
    }

    const chosen: JsonValue = isChoiceList(value.value) ? [...value.value] : value.value;

    return { kind: "value", value: chosen } satisfies FilterRefValue;
  }

  if (ref.at === undefined) {
    return { kind: "missing" } satisfies FilterRefValue;
  }

  if (isPreviousPart(ref.at) && !value.compare) {
    return { kind: "off" } satisfies FilterRefValue;
  }

  const bounds = periodBoundsOf(value.range, today);

  if (bounds === null) {
    return isPreviousPart(ref.at) ? ({ kind: "off" } satisfies FilterRefValue) : UNSET;
  }

  return { kind: "value", value: PART_OF[ref.at](bounds) } satisfies FilterRefValue;
};

/** The label a period reads as in its picker. */
export const periodLabelOf = (range: PeriodRange) =>
  isDateRange(range) ? `${range.from} – ${range.to}` : PERIOD_PRESET_LABELS[range];

const CALENDAR_DATE = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** The calendar date (YYYY-MM-DD) it is at `instant` where the viewer is: what periods count from. */
export const calendarDateOf = (instant: Date) => CALENDAR_DATE.format(instant);
