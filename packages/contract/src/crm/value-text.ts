/**
 * The text forms numbers, dates and timestamps travel in: what a filter value, a written value
 * and the database's own text are checked against, on the server and in the grid alike (a date
 * alone is `isCalendarDate`).
 */
import { isCalendarDate } from "./value-schema";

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

/** True for a finite decimal number in plain or exponent notation. */
export const isNumericText = (text: string) => text.length <= 100 && DECIMAL_TEXT.test(text);
