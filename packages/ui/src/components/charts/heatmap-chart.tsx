"use client";

import { cell, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_THEME, datumTooltip, shadeOf, shareOf } from "../../lib/chart-kit.ts";

/** Shades of the first chart color, lightest first: a cell takes the one its share of the top reaches. */
export const SHADES = [0, 0.2, 0.4, 0.6, 0.8, 1].map((share) => shadeOf(share));

/** The shade a value takes, by its share of the largest. */
export const shadeIndexOf = (value: number, max: number) =>
  Math.min(SHADES.length - 1, Math.round(shareOf(value, max) * (SHADES.length - 1)));

interface HeatCell {
  value: number;
  x: string;
  y: string;
}

/** A grid of two categories, each cell shaded by its number. */
export const HeatmapChart = ({
  ariaLabel,
  cells,
  format,
  xs,
  ys,
}: {
  ariaLabel: string;
  cells: readonly HeatCell[];
  format: FormatNumber;
  xs: readonly string[];
  ys: readonly string[];
}) => {
  const definition = useMemo(() => {
    const max = Math.max(0, ...cells.map((entry) => entry.value));

    return defineChart({
      color: { domain: SHADES.map((_, index) => index), range: SHADES },
      marks: [
        cell(cells, {
          color: (entry) => shadeIndexOf(entry.value, max),
          inset: 1.5,
          radius: 3,
          x: "x",
          y: "y",
        }),
      ],
      scales: {
        x: { axis: { line: false, ticks: { size: 0 } }, scale: scaleBand<string>().domain(xs) },
        y: { axis: { line: false, ticks: { size: 0 } }, scale: scaleBand<string>().domain(ys) },
      },
      theme: CHART_THEME,
      tooltip: datumTooltip<HeatCell>((entry) => ({
        rows: [{ label: "Value", value: format(entry.value) }],
        title: `${entry.y} · ${entry.x}`,
      })),
    });
  }, [cells, format, xs, ys]);

  return (
    <Chart
      ariaLabel={ariaLabel}
      className="text-xs"
      definition={definition}
      height={Math.max(160, ys.length * 30 + 40)}
    />
  );
};
