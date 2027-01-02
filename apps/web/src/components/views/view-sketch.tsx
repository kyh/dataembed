import { Icon } from "@repo/ui/components/icon";
import type { ReactNode } from "react";

const ROWS = [0, 1, 2, 3, 4];

const COLUMNS = [
  { cards: 3, x: 16 },
  { cards: 2, x: 62 },
  { cards: 3, x: 108 },
  { cards: 1, x: 154 },
];

const BARS = [18, 30, 24, 42, 36, 54, 47];

const DAYS = Array.from({ length: 28 }, (_, day) => day);

const BUSY_DAYS = new Set([3, 8, 9, 16, 19, 24]);

const QUERY = [
  { end: 78, start: 34 },
  { end: 126, start: 42 },
  { end: 104, start: 42 },
];

const SKETCHES = {
  "calendar/month": DAYS.map((day) => (
    <rect
      key={day}
      x={27 + (day % 7) * 22}
      y={12 + Math.floor(day / 7) * 20}
      width="18"
      height="16"
      rx="2.5"
      className={BUSY_DAYS.has(day) ? "fill-foreground/35" : "fill-foreground/8"}
    />
  )),
  chart: BARS.map((height, index) => (
    <rect
      key={height}
      x={26 + index * 22}
      y={82 - height}
      width="14"
      height={height}
      rx="2.5"
      className={index === 5 ? "fill-foreground/35" : "fill-foreground/12"}
    />
  )),
  documents: [0, 1].map((card) => (
    <g key={card}>
      <rect x={20 + card * 83} y="14" width="77" height="82" rx="5" className="fill-card" />
      <rect
        x={28 + card * 83}
        y="23"
        width="34"
        height="5"
        rx="2.5"
        className="fill-foreground/35"
      />
      <rect x={34 + card * 83} y="36" width="46" height="4" rx="2" className="fill-foreground/12" />
      <rect x={34 + card * 83} y="46" width="30" height="4" rx="2" className="fill-foreground/12" />
      <rect x={34 + card * 83} y="56" width="40" height="4" rx="2" className="fill-foreground/12" />
    </g>
  )),
  table: ROWS.map((row) => (
    <g key={row}>
      <rect
        x="20"
        y={15 + row * 17}
        width="44"
        height="6"
        rx="3"
        className={row === 0 ? "fill-foreground/35" : "fill-foreground/16"}
      />
      <rect x="82" y={15 + row * 17} width="30" height="6" rx="3" className="fill-foreground/10" />
      <rect x="130" y={15 + row * 17} width="50" height="6" rx="3" className="fill-foreground/10" />
      <rect x="0" y={26 + row * 17} width="200" height="1" className="fill-foreground/6" />
    </g>
  )),
  "kanban/board": COLUMNS.map(({ cards, x }) => (
    <g key={x}>
      <rect x={x} y="13" width="20" height="5" rx="2.5" className="fill-foreground/35" />
      {ROWS.slice(0, cards).map((card) => (
        <rect
          key={card}
          x={x}
          y={25 + card * 24}
          width="40"
          height="20"
          rx="3.5"
          className="fill-card"
        />
      ))}
    </g>
  )),
  page: (
    <>
      <rect x="20" y="14" width="102" height="56" rx="5" className="fill-card" />
      <circle cx="48" cy="48" r="9" className="fill-foreground/16" />
      <circle cx="76" cy="34" r="5" className="fill-foreground/35" />
      <circle cx="98" cy="52" r="12" className="fill-foreground/10" />
      <rect x="130" y="14" width="50" height="25" rx="5" className="fill-card" />
      <rect x="137" y="23" width="26" height="6" rx="3" className="fill-foreground/35" />
      <rect x="130" y="45" width="50" height="25" rx="5" className="fill-card" />
      <rect x="137" y="54" width="18" height="6" rx="3" className="fill-foreground/16" />
      <rect x="20" y="77" width="160" height="30" rx="5" className="fill-card" />
    </>
  ),
  sql: (
    <>
      <rect width="42" height="96" className="fill-foreground/5" />
      {ROWS.map((row) => (
        <rect
          key={row}
          x="10"
          y={16 + row * 13}
          width="22"
          height="4"
          rx="2"
          className="fill-foreground/16"
        />
      ))}
      {QUERY.map(({ end, start }, line) => (
        <rect
          key={end}
          x={start + 20}
          y={18 + line * 13}
          width={end - start}
          height="5"
          rx="2.5"
          className={line === 0 ? "fill-foreground/35" : "fill-foreground/16"}
        />
      ))}
      <rect x="54" y="62" width="134" height="1" className="fill-foreground/10" />
      <rect x="54" y="72" width="60" height="4" rx="2" className="fill-foreground/10" />
      <rect x="54" y="83" width="48" height="4" rx="2" className="fill-foreground/10" />
    </>
  ),
} satisfies Record<string, ReactNode>;

const sketchOf = new Map<string, ReactNode>(Object.entries(SKETCHES));

/** The shape of a view at a glance: a view type's by its id, `page`, `sql`; any other its icon. */
export const ViewSketch = ({ icon, of }: { icon: string; of: string }) => {
  const sketch = sketchOf.get(of);

  return (
    <span
      aria-hidden="true"
      className="flex h-26 w-full items-center justify-center overflow-hidden rounded-t-card border-b bg-fill-hover"
    >
      {sketch === undefined ? (
        <Icon name={icon} className="size-5 text-subtle-foreground" />
      ) : (
        <svg viewBox="0 3 200 78" preserveAspectRatio="xMidYMin slice" className="size-full">
          {sketch}
        </svg>
      )}
    </span>
  );
};
