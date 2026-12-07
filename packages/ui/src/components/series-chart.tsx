"use client";

import { MUTED_FILL } from "../lib/chart-kit.ts";
import { CartesianChart } from "./charts/cartesian-chart.tsx";
import { DonutChart } from "./charts/donut-chart.tsx";

type SeriesChartKind = "area" | "bar" | "line" | "pie";

interface SeriesChartProps {
  className?: string;
  /** A value on the value axis, short and in its unit ("$1.2M"). */
  formatTick: (value: number) => string;
  /** A value as the tooltip shows it (currency, decimals). */
  formatValue: (value: number) => string;
  kind: SeriesChartKind;
  /**
   * One per category (an axis tick, a slice): a value per series, in its order. A category with a
   * color of its own (a CSS color) keeps it as the one series' bar or slice.
   */
  rows: readonly {
    color?: string;
    key: string;
    label: string;
    values: readonly (number | null)[];
  }[];
  /** A series with a color of its own keeps it; the others take the theme's chart colors. */
  series: readonly { color?: string; key: string; label: string }[];
  /** Bars and areas stack: the series are parts of one whole. */
  stacked?: boolean;
}

/**
 * Series of numbers by category as a bar, line, area or pie chart, in the theme's chart colors or
 * the categories' own, with a tooltip and (for several series) a legend. A pie shows the first
 * series, a slice a row.
 */
export const SeriesChart = ({
  className,
  formatTick,
  formatValue,
  kind,
  rows,
  series,
  stacked = false,
}: SeriesChartProps) => {
  const ownColors = series.length === 1 && rows.some((row) => row.color !== undefined);
  const title = series.map((entry) => entry.label).join(", ");

  if (kind === "pie") {
    return (
      <DonutChart
        ariaLabel={title}
        className={className}
        format={formatValue}
        parts={rows.map((row) => ({
          color: ownColors ? (row.color ?? MUTED_FILL) : undefined,
          label: row.label,
          value: row.values[0] ?? 0,
        }))}
      />
    );
  }

  return (
    <CartesianChart
      ariaLabel={title}
      categories={rows.map((row) => row.label)}
      className={className}
      format={formatValue}
      formatTick={formatTick}
      kind={kind}
      series={series.map((entry, at) => ({
        color: entry.color,
        colors: ownColors ? rows.map((row) => row.color ?? MUTED_FILL) : undefined,
        label: entry.label,
        values: rows.map((row) => row.values[at] ?? null),
      }))}
      stacked={stacked}
    />
  );
};
