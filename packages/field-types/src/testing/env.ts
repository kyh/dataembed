/** Sets the zone `Date` and `Intl` read, so a date test means the same on every machine. */
export const setTimeZone = (zone: string) => {
  process.env.TZ = zone;
};
