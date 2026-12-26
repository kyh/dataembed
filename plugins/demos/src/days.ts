/** The first day of the month `months` before a day's. */
export const monthStart = (day: string, months: number) =>
  new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - months, 1))
    .toISOString()
    .slice(0, 10);

/** The same day a year before, February 28 for a leap day. */
export const yearBefore = (day: string) =>
  `${String(Number(day.slice(0, 4)) - 1)}${day.slice(4).replace("-02-29", "-02-28")}`;
