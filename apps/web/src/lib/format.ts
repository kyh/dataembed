import { formatPinnedDate } from "@repo/datagrid/lib/data-grid-values";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "just now", "5m ago", "3h ago", "2d ago", then the date (`formatOlder`, the pinned UTC date by
 * default). Depends on `now`, so render it only after hydration (see `TimeAgo`), never on the
 * server.
 */
export const formatRelative = (
  value: Date | string | number,
  now: number,
  formatOlder: (value: Date | string | number) => string = formatPinnedDate,
): string => {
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
  return formatOlder(value);
};
