const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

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
) => {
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

const USD = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });

/** What AI work cost, in dollars. */
export const formatCents = (cents: number) => USD.format(cents / 100);
