const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The viewer's locale, as their dates and numbers are: "5m ago" in en-US, "vor 5 m" in de. */
const VIEWER_RELATIVE = new Intl.RelativeTimeFormat(undefined, { style: "narrow" });

/**
 * "just now", then minutes, hours and days ago as `relative` words them, then the date
 * (`formatOlder`). Depends on `now`, so render it only after hydration (see `TimeAgo`), never on
 * the server.
 */
export const formatRelative = (
  value: Date | string | number,
  now: number,
  formatOlder: (value: Date | string | number) => string,
  relative = VIEWER_RELATIVE,
): string => {
  const elapsed = now - new Date(value).getTime();
  if (elapsed < MINUTE) {
    return "just now";
  }
  if (elapsed < HOUR) {
    return relative.format(-Math.floor(elapsed / MINUTE), "minute");
  }
  if (elapsed < DAY) {
    return relative.format(-Math.floor(elapsed / HOUR), "hour");
  }
  if (elapsed < 7 * DAY) {
    return relative.format(-Math.floor(elapsed / DAY), "day");
  }
  return formatOlder(value);
};
