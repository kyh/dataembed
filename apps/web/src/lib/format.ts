const dateFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC" });

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

// No zone: the viewer's own. Only for text rendered after hydration.
const localDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const numberFormatter = new Intl.NumberFormat("en-US");

/**
 * Formats a timestamp in UTC using the en-US short style. Pinning both the
 * locale and the zone keeps the server and client renders identical, so a date
 * can't trigger a hydration mismatch; the formatter is module-level so it isn't
 * rebuilt per row.
 */
export const formatDate = (value: Date | string | number): string =>
  dateFormatter.format(new Date(value));

/** Date and time in UTC ("Oct 25, 2026, 3:04 PM UTC"), pinned like `formatDate`. */
export const formatDateTime = (value: Date | string | number): string =>
  `${dateTimeFormatter.format(new Date(value))} UTC`;

/**
 * Date and time in the viewer's time zone ("10/15/2026, 11:30 AM"). Differs between server and
 * browser, so render it only after hydration (`useHydrated`), with `formatDateTime` before.
 */
export const formatLocalDateTime = (value: Date | string | number): string =>
  localDateTimeFormatter.format(new Date(value));

/** A count with thousands separators, pinned to en-US. */
export const formatCount = (value: number): string => numberFormatter.format(value);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "just now", "5m ago", "3h ago", "2d ago", then the date. Depends on `now`, so render it only
 * after hydration (see `TimeAgo`), never on the server.
 */
export const formatRelative = (value: Date | string | number, now: number): string => {
  const elapsed = now - new Date(value).getTime();
  if (elapsed < MINUTE) {
    return "just now";
  }
  if (elapsed < HOUR) {
    return `${Math.floor(elapsed / MINUTE)}m ago`;
  }
  if (elapsed < DAY) {
    return `${Math.floor(elapsed / HOUR)}h ago`;
  }
  if (elapsed < 7 * DAY) {
    return `${Math.floor(elapsed / DAY)}d ago`;
  }
  return formatDate(value);
};
