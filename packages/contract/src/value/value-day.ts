import type { JsonValue } from "./value-schema.ts";
import { isCalendarDate, isText } from "./value-schema.ts";

/** The calendar day (`YYYY-MM-DD`) a date holds, or an instant falls on in `timeZone`; null for neither. */
export const dayOf = (value: JsonValue | undefined, timeZone: string) => {
  if (value === undefined || !isText(value)) {
    return null;
  }

  if (isCalendarDate(value)) {
    return value;
  }

  const instant = new Date(value);

  return Number.isNaN(instant.getTime()) ? null : instant.toLocaleDateString("sv-SE", { timeZone });
};
