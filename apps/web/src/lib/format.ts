const dateFormatter = new Intl.DateTimeFormat("en-US", { timeZone: "UTC" });

/**
 * Formats a timestamp in UTC using the en-US short style. Pinning both the
 * locale and the zone keeps the server and client renders identical, so a date
 * can't trigger a hydration mismatch; the formatter is module-level so it isn't
 * rebuilt per row.
 */
export const formatDate = (value: Date | string | number): string =>
  dateFormatter.format(new Date(value));
