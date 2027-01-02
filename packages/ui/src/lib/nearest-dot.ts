export interface PlacedDot {
  r: number;
  x: number;
  y: number;
}

const REACH = 12;
const TURN = Math.PI * (3 - Math.sqrt(5));
const MOST_SPREAD = 28;

/** The dot a pointer means: the smallest it's on, else the closest within reach; null for none. */
export const nearestDot = <T extends PlacedDot>(dots: readonly T[], x: number, y: number) => {
  let nearest: { dot: T; gap: number } | null = null;

  for (const dot of dots) {
    const gap = Math.max(0, Math.hypot(dot.x - x, dot.y - y) - dot.r);

    if (
      gap <= REACH &&
      (nearest === null || gap < nearest.gap || (gap === nearest.gap && dot.r < nearest.dot.r))
    ) {
      nearest = { dot, gap };
    }
  }

  return nearest?.dot ?? null;
};

/** Dots that would hide each other at one spot, set out around it instead, the largest inmost. */
export const spreadDots = <T extends PlacedDot>(dots: readonly T[]) => {
  const spotOf = ({ x, y }: PlacedDot) => `${String(Math.round(x))},${String(Math.round(y))}`;
  const counts = new Map<string, number>();

  for (const dot of dots) {
    counts.set(spotOf(dot), (counts.get(spotOf(dot)) ?? 0) + 1);
  }

  const before = new Map<string, number>();

  return dots.map((dot) => {
    const spot = spotOf(dot);
    const at = before.get(spot) ?? 0;
    const gap = Math.min(dot.r * 1.7, MOST_SPREAD / Math.sqrt(counts.get(spot) ?? 1));
    before.set(spot, at + 1);

    return {
      ...dot,
      x: dot.x + Math.cos(at * TURN) * Math.sqrt(at) * gap,
      y: dot.y + Math.sin(at * TURN) * Math.sqrt(at) * gap,
    };
  });
};

const TOWARD = {
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
} as const;

const isArrow = (key: string): key is keyof typeof TOWARD => key in TOWARD;

/**
 * The dot a key leads to from `from`: an arrow to the closest one that way, Page Up and Page Down
 * to the one before and after in `dots`, Home and End to either end. Null for any other key.
 */
export const dotForKey = <T extends PlacedDot>(dots: readonly T[], from: T | null, key: string) => {
  if (key === "Home" || (from === null && (isArrow(key) || key.startsWith("Page")))) {
    return dots[0] ?? null;
  }

  if (key === "End") {
    return dots.at(-1) ?? null;
  }

  if (from === null) {
    return null;
  }

  if (key === "PageDown" || key === "PageUp") {
    return dots[dots.indexOf(from) + (key === "PageDown" ? 1 : -1)] ?? from;
  }

  if (!isArrow(key)) {
    return null;
  }

  const [towardX, towardY] = TOWARD[key];
  let best = { cost: Number.POSITIVE_INFINITY, dot: from };

  for (const dot of dots) {
    const [dx, dy] = [dot.x - from.x, dot.y - from.y];
    const along = dx * towardX + dy * towardY;
    const cost = along + 2 * Math.abs(dx * towardY + dy * towardX);

    if (along > 0.5 && cost < best.cost) {
      best = { cost, dot };
    }
  }

  return best.dot;
};
