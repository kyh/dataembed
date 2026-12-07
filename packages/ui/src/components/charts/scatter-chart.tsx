"use client";

import { defineChart, dot, lineY } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_PALETTE, CHART_THEME, colorAt, datumTooltip } from "../../lib/chart-kit.ts";
import { trendOf } from "../../lib/chart-math.ts";
import { ChartLegend } from "./chart-legend.tsx";

export interface ScatterPoint {
  group: string | null;
  label: string | null;
  size: number | null;
  x: number;
  y: number;
}

interface ScatterAxis {
  format: FormatNumber;
  formatTick: FormatNumber;
  label: string;
}

const NO_GROUP = "All";

/** Two numbers per row as dots, colored by group and sized by a third, with an optional trend line. */
export const ScatterChart = ({
  ariaLabel,
  height = 280,
  points,
  trend = false,
  x,
  y,
}: {
  ariaLabel: string;
  height?: number;
  points: readonly ScatterPoint[];
  trend?: boolean;
  x: ScatterAxis;
  y: ScatterAxis;
}) => {
  const groups = useMemo(
    () => [...new Set(points.map((point) => point.group ?? NO_GROUP))],
    [points],
  );

  const definition = useMemo(() => {
    const sizes = points.flatMap((point) => (point.size === null ? [] : [point.size]));
    const largest = Math.max(1, ...sizes);
    const line = trend ? trendOf(points) : null;

    return defineChart({
      color: { domain: groups, range: CHART_PALETTE },
      focus: "nearest",
      marks: [
        ...(line === null
          ? []
          : [
              decorative(
                lineY(line, {
                  stroke: "var(--muted-foreground)",
                  strokeDasharray: "4 3",
                  strokeWidth: 1.5,
                  x: "x",
                  y: "y",
                }),
              ),
            ]),
        dot(points, {
          color: (point) => point.group ?? NO_GROUP,
          fillOpacity: 0.75,
          r: (point) => point.size ?? 0,
          rScale: (size) => (sizes.length === 0 ? 4.5 : 3 + Math.sqrt(size / largest) * 11),
          x: "x",
          y: "y",
        }),
      ],
      scales: {
        x: {
          axis: { label: x.label, line: true, ticks: { format: x.formatTick, size: 0 } },
          nice: true,
          scale: scaleLinear,
        },
        y: {
          axis: { label: y.label, line: false, ticks: { format: y.formatTick, size: 0 } },
          grid: true,
          nice: true,
          scale: scaleLinear,
        },
      },
      theme: CHART_THEME,
      tooltip: datumTooltip<ScatterPoint>((point) => ({
        color: colorAt(groups.indexOf(point.group ?? NO_GROUP)),
        rows: [
          ...(point.group === null ? [] : [{ label: "Group", value: point.group }]),
          { label: x.label, value: x.format(point.x) },
          { label: y.label, value: y.format(point.y) },
        ],
        title: point.label ?? `${x.format(point.x)}, ${y.format(point.y)}`,
      })),
    });
  }, [groups, points, trend, x, y]);

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Chart ariaLabel={ariaLabel} className="text-xs" definition={definition} height={height} />
      {groups.length < 2 ? null : (
        <ChartLegend
          items={groups.map((group, index) => ({ color: colorAt(index), label: group }))}
        />
      )}
    </div>
  );
};
