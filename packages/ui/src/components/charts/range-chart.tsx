"use client";

import { barX, defineChart, dot } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_PALETTE, CHART_THEME, TOOLTIP_CLASS } from "../../lib/chart-kit.ts";
import { ChartLegend } from "./chart-legend.tsx";

/** A category's range: from low to high, with a dot at `value` inside it when given. */
export interface ChartRange {
  category: string;
  high: number;
  low: number;
  value: number | null;
}

const ROW_HEIGHT = 30;

/**
 * Ranges by category: `dumbbell` joins two values (a hollow dot for the earlier, a solid one for
 * the later), `band` draws low to high as a bar with a dot for a middle value.
 */
export const RangeChart = ({
  ariaLabel,
  format,
  formatTick,
  labels,
  ranges,
  look,
}: {
  ariaLabel: string;
  format: FormatNumber;
  formatTick: FormatNumber;
  /** dumbbell: [from, to]; band: [low–high, value]. */
  labels: readonly [string, string];
  ranges: readonly ChartRange[];
  look: "band" | "dumbbell";
}) => {
  const [first, second] = [CHART_PALETTE[1], CHART_PALETTE[0]];

  const definition = useMemo(() => {
    const ends =
      look === "dumbbell"
        ? ranges.flatMap((range) => [
            { at: range.low, category: range.category, end: labels[0] },
            { at: range.high, category: range.category, end: labels[1] },
          ])
        : ranges.flatMap((range) =>
            range.value === null
              ? []
              : [{ at: range.value, category: range.category, end: labels[1] }],
          );

    return defineChart({
      color: { domain: labels, range: [first, second] },
      focus: "group-y",
      marks: [
        barX(ranges, {
          fill: look === "dumbbell" ? "var(--muted-foreground)" : first,
          fillOpacity: look === "dumbbell" ? 0.4 : 0.35,
          maxThickness: look === "dumbbell" ? 2 : 10,
          radius: look === "dumbbell" ? 0 : 5,
          x1: "low",
          x2: "high",
          y: "category",
        }),
        dot(ends, {
          color: "end",
          r: 5,
          stroke: "var(--background)",
          strokeWidth: 1.5,
          x: "at",
          y: "category",
        }),
      ],
      maxFocusDistance: Number.POSITIVE_INFINITY,
      scales: {
        x: {
          axis: { line: false, ticks: { format: formatTick, size: 0 } },
          grid: true,
          nice: true,
          scale: scaleLinear,
        },
        y: {
          axis: { line: false, ticks: { size: 0 } },
          scale: scalePoint()
            .domain(ranges.map((range) => range.category))
            .padding(0.5),
        },
      },
      theme: CHART_THEME,
      tooltip: {
        className: TOOLTIP_CLASS,
        content: (points) => {
          const category = points[0]?.yValue;
          const range = ranges.find((entry) => entry.category === category);

          if (range === undefined) {
            return { rows: [] };
          }

          return {
            rows:
              look === "dumbbell"
                ? [
                    { color: first, label: labels[0], value: format(range.low) },
                    { color: second, label: labels[1], value: format(range.high) },
                    { label: "Change", value: format(range.high - range.low) },
                  ]
                : [
                    { label: labels[0], value: `${format(range.low)} – ${format(range.high)}` },
                    ...(range.value === null
                      ? []
                      : [{ color: second, label: labels[1], value: format(range.value) }]),
                  ],
            title: range.category,
          };
        },
        use: tooltip,
      },
    });
  }, [first, format, formatTick, labels, ranges, second, look]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Chart
        ariaLabel={ariaLabel}
        className="text-xs"
        definition={definition}
        height={ranges.length * ROW_HEIGHT + 36}
      />
      <ChartLegend
        items={[
          {
            color: look === "dumbbell" ? first : `color-mix(in oklab, ${first} 35%, transparent)`,
            label: labels[0],
          },
          { color: second, label: labels[1] },
        ]}
      />
    </div>
  );
};
