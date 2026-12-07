"use client";

import { barY, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_PALETTE, CHART_THEME, datumTooltip } from "../../lib/chart-kit.ts";
import { waterfallOf } from "../../lib/chart-math.ts";

const FILLS = {
  down: "var(--dot-red)",
  total: CHART_PALETTE[0],
  up: "var(--dot-green)",
} as const;

/** A running total built up from steps that add (green) or take away (red), ending in its total. */
export const WaterfallChart = ({
  ariaLabel,
  format,
  formatTick,
  height = 260,
  steps,
  total,
}: {
  ariaLabel: string;
  format: FormatNumber;
  formatTick: FormatNumber;
  height?: number;
  steps: readonly { label: string; value: number }[];
  total?: string;
}) => {
  const definition = useMemo(() => {
    const bars = waterfallOf(steps, total);

    return defineChart({
      marks: [
        barY(bars, {
          fill: (bar) => FILLS[bar.kind],
          maxThickness: 48,
          radius: 3,
          x: "label",
          y1: "start",
          y2: "end",
        }),
      ],
      scales: {
        x: {
          axis: { line: true, ticks: { size: 0 } },
          scale: scaleBand()
            .domain(bars.map((bar) => bar.label))
            .padding(0.25),
        },
        y: {
          axis: { line: false, ticks: { format: formatTick, size: 0 } },
          grid: true,
          nice: true,
          scale: scaleLinear,
        },
      },
      theme: CHART_THEME,
      tooltip: datumTooltip<(typeof bars)[number]>((bar) => ({
        color: FILLS[bar.kind],
        rows: [
          {
            label: bar.kind === "total" ? "Total" : "Change",
            value: bar.kind === "up" ? `+${format(bar.value)}` : format(bar.value),
          },
          ...(bar.kind === "total" ? [] : [{ label: "Running total", value: format(bar.end) }]),
        ],
        title: bar.label,
      })),
    });
  }, [format, formatTick, steps, total]);

  return (
    <Chart ariaLabel={ariaLabel} className="text-xs" definition={definition} height={height} />
  );
};
