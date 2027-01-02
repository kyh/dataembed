type Unit = "day" | "decade" | "month" | "quarter" | "week" | "year";

const DAY_MS = 86_400_000;
const MOST_COLUMNS = 60;
const LEAST_COLUMN = 10;
const LABEL_ROOM = 44;
const LARGEST_DOT = 30;
const COLUMN_FILL = 0.84;
const LEAST_TALL = 8;
const YEARS_REACHED = 150;

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

const INDEX_OF: Record<Unit, (date: Date) => number> = {
  day: (date) => Math.floor(date.getTime() / DAY_MS),
  decade: (date) => Math.floor(date.getUTCFullYear() / 10),
  month: (date) => date.getUTCFullYear() * 12 + date.getUTCMonth(),
  quarter: (date) => date.getUTCFullYear() * 4 + Math.floor(date.getUTCMonth() / 3),
  week: (date) => Math.floor((Math.floor(date.getTime() / DAY_MS) + 3) / 7),
  year: (date) => date.getUTCFullYear(),
};

const START_OF: Record<Unit, (index: number) => Date> = {
  day: (index) => new Date(index * DAY_MS),
  decade: (index) => new Date(Date.UTC(index * 10, 0)),
  month: (index) => new Date(Date.UTC(Math.floor(index / 12), index % 12)),
  quarter: (index) => new Date(Date.UTC(Math.floor(index / 4), (index % 4) * 3)),
  week: (index) => new Date((index * 7 - 3) * DAY_MS),
  year: (index) => new Date(Date.UTC(index, 0)),
};

const UNITS = ["day", "week", "month", "quarter", "year", "decade"] as const;

const labelOf = (date: Date, unit: Unit) => {
  if (unit === "day") {
    return date.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
  }

  return unit === "week" && date.getUTCMonth() > 0
    ? date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })
    : String(date.getUTCFullYear());
};

/**
 * Which days share a timeline: those within a century and a half of the middle one, so a year
 * typed wrong doesn't squeeze the rest into one column.
 */
export const daysInReach = (days: readonly string[]) => {
  const middle = days.toSorted()[Math.floor(days.length / 2)];
  const year = middle === undefined ? 0 : dateOf(middle).getUTCFullYear();

  return new Set(
    days.filter((day) => Math.abs(dateOf(day).getUTCFullYear() - year) <= YEARS_REACHED),
  );
};

interface Box {
  height: number;
  width: number;
}

const unitFor = (first: Date, last: Date, width: number) => {
  const most = Math.max(1, Math.min(MOST_COLUMNS, Math.floor(width / LEAST_COLUMN)));

  return UNITS.find((unit) => INDEX_OF[unit](last) - INDEX_OF[unit](first) < most) ?? "decade";
};

const packingOf = (column: number, fullest: number, height: number) => {
  let best = { abreast: 1, size: 0 };

  for (let abreast = 1; abreast <= 30; abreast += 1) {
    const size = Math.min(
      (column * COLUMN_FILL) / abreast,
      height / Math.ceil(fullest / abreast),
      LARGEST_DOT,
    );

    if (size > best.size) {
      best = { abreast, size };
    }
  }

  return best;
};

const ticksOf = (unit: Unit, first: number, columns: number, column: number) => {
  let before = labelOf(START_OF[unit](first), unit);
  const ticks = unit === "day" ? [{ label: before, x: 0 }] : [];

  for (let at = 1; at < columns; at += 1) {
    const label = labelOf(START_OF[unit](first + at), unit);
    const x = at * column;

    if (label !== before && x - (ticks.at(-1)?.x ?? -LABEL_ROOM) >= LABEL_ROOM) {
      ticks.push({ label, x });
    }

    before = label;
  }

  return (ticks[0]?.x ?? LABEL_ROOM) >= LABEL_ROOM
    ? [{ label: labelOf(START_OF[unit](first), unit), x: 0 }, ...ticks]
    : ticks;
};

/**
 * Days stacked as dots over a time axis, from the floor up, in the finest column (a day to a decade)
 * the width has room for. `dots` keeps the order of `days`, which is also the order a column
 * stacks in; `xOf` is where a day falls along the axis, null outside it. Null without a day.
 */
export const stackDots = (days: readonly string[], { height, width }: Box) => {
  const sorted = days.toSorted();
  const [first, last] = [sorted[0], sorted.at(-1)];

  if (first === undefined || last === undefined) {
    return null;
  }

  const unit = unitFor(dateOf(first), dateOf(last), width);
  const indexOf = INDEX_OF[unit];
  const start = indexOf(dateOf(first));
  const columns = indexOf(dateOf(last)) - start + 1;
  const column = width / columns;
  const counts = new Map<number, number>();

  const placed = days.map((day) => {
    const at = indexOf(dateOf(day)) - start;
    const below = counts.get(at) ?? 0;
    counts.set(at, below + 1);

    return { at, below };
  });

  const { abreast, size } = packingOf(column, Math.max(LEAST_TALL, ...counts.values()), height);
  const margin = (column - size * abreast) / 2;

  return {
    dots: placed.map(({ at, below }) => ({
      x: at * column + margin + ((below % abreast) + 0.5) * size,
      y: height - (Math.floor(below / abreast) + 0.5) * size,
    })),
    size,
    ticks: ticksOf(unit, start, columns, column),
    unit,
    xOf: (day: string) => {
      const at = indexOf(dateOf(day)) - start;

      return at < 0 || at >= columns ? null : (at + 0.5) * column;
    },
  };
};
