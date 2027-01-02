const iso = (date: Date) => date.toISOString().slice(0, 10);

export const monthOf = (today: string, delta: number) => {
  const start = new Date(`${today}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() + delta, 1);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const first = iso(start);

  return {
    days: Array.from(
      { length: end.getUTCDate() },
      (_, index) => `${first.slice(0, 8)}${String(index + 1).padStart(2, "0")}`,
    ),
    first,
    label: start.toLocaleDateString("en-US", { month: "long", timeZone: "UTC", year: "numeric" }),
    last: iso(end),
    offset: (start.getUTCDay() + 6) % 7,
  };
};
