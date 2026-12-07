/** The least-squares line through the points, as its two ends; null when x doesn't vary. */
export const trendOf = (points: readonly { x: number; y: number }[]) => {
  const count = points.length;

  if (count < 2) {
    return null;
  }

  const meanX = points.reduce((sum, point) => sum + point.x, 0) / count;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / count;
  const spread = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);

  if (spread === 0) {
    return null;
  }

  const slope =
    points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / spread;

  const xs = points.map((point) => point.x);
  const [from, to] = [Math.min(...xs), Math.max(...xs)];

  return [
    { x: from, y: meanY + slope * (from - meanX) },
    { x: to, y: meanY + slope * (to - meanX) },
  ] as const;
};

/** Values counted into `count` equal bins from the least to the greatest; the last bin holds its top. */
export const binsOf = (values: readonly number[], count: number) => {
  if (values.length === 0) {
    return [];
  }

  const [least, greatest] = [Math.min(...values), Math.max(...values)];
  const width = greatest === least ? 1 : (greatest - least) / count;
  const bins = Array.from({ length: greatest === least ? 1 : count }, (_, index) => ({
    count: 0,
    from: least + index * width,
    to: least + (index + 1) * width,
  }));

  for (const value of values) {
    const bin = bins[Math.min(bins.length - 1, Math.floor((value - least) / width))];

    if (bin !== undefined) {
      bin.count += 1;
    }
  }

  return bins;
};

const quantileOf = (sorted: readonly number[], at: number) => {
  const position = (sorted.length - 1) * at;
  const below = Math.floor(position);
  const low = sorted[below] ?? 0;
  const high = sorted[Math.min(sorted.length - 1, below + 1)] ?? low;

  return low + (high - low) * (position - below);
};

/** Five numbers that sum up a spread: least, quartiles and greatest, interpolated; null for none. */
export const quartilesOf = (values: readonly number[]) => {
  if (values.length === 0) {
    return null;
  }

  const sorted = values.toSorted((left, right) => left - right);

  return {
    max: sorted.at(-1) ?? 0,
    median: quantileOf(sorted, 0.5),
    min: sorted[0] ?? 0,
    q1: quantileOf(sorted, 0.25),
    q3: quantileOf(sorted, 0.75),
  };
};

/**
 * Each step of a waterfall as the bar it draws, from the running total before it to after it;
 * with `total`, a last bar from zero to the end, so labeled.
 */
export const waterfallOf = (
  steps: readonly { label: string; value: number }[],
  total: string | undefined,
) => {
  const bars = steps.reduce<{ end: number; kind: "down" | "total" | "up"; label: string; start: number; value: number }[]>(
    (all, step) => {
      const start = all.at(-1)?.end ?? 0;

      return [
        ...all,
        {
          end: start + step.value,
          kind: step.value < 0 ? "down" : "up",
          label: step.label,
          start,
          value: step.value,
        },
      ];
    },
    [],
  );

  const end = bars.at(-1)?.end ?? 0;

  return total === undefined
    ? bars
    : [...bars, { end, kind: "total" as const, label: total, start: 0, value: end }];
};
