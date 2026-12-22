/** Pins this test process's time zone. */
export const setTimeZone = (zone: string) => {
  process.env.TZ = zone;
};
