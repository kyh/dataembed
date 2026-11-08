"use client";

import { useMemo } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  XAxis,
  YAxis,
} from "recharts";

import type { ChartConfig } from "./chart";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "./chart";

export type SeriesChartKind = "area" | "bar" | "line" | "pie";

export interface SeriesChartProps {
  className?: string;
  /** A value as the tooltip shows it (currency, decimals). */
  formatValue: (value: number) => string;
  kind: SeriesChartKind;
  /** One per category (an axis tick, a slice): a value per series, in its order. */
  rows: readonly { key: string; label: string; values: readonly (number | null)[] }[];
  series: readonly { key: string; label: string }[];
  /** Bars and areas stack: the series are parts of one whole. */
  stacked?: boolean;
}

/** The theme has five chart colors: more series or slices take them in turn. */
const colorOf = (index: number) => `var(--chart-${(index % 5) + 1})`;

const dataKeyOf = (index: number) => `s${index}`;

const COMPACT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, notation: "compact" });
const compact = (value: number) => COMPACT.format(value);

/**
 * Series of numbers by category as a bar, line, area or pie chart, in the theme's chart colors,
 * with a tooltip and (for several series) a legend. A pie shows the first series, a slice a row.
 */
export const SeriesChart = ({
  className,
  formatValue,
  kind,
  rows,
  series,
  stacked = false,
}: SeriesChartProps) => {
  const config = useMemo(
    (): ChartConfig =>
      Object.fromEntries(
        series.map((entry, index) => [
          dataKeyOf(index),
          { color: colorOf(index), label: entry.label },
        ]),
      ),
    [series],
  );
  const data = useMemo(
    () =>
      rows.map((row) => ({
        ...Object.fromEntries(row.values.map((value, at) => [dataKeyOf(at), value])),
        label: row.label,
      })),
    [rows],
  );
  if (kind === "pie") {
    return (
      <ChartContainer config={config} className={className}>
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent formatValue={formatValue} hideLabel />} />
          <Pie
            data={data.map((row, index) => ({ ...row, fill: colorOf(index) }))}
            dataKey={dataKeyOf(0)}
            nameKey="label"
            innerRadius="45%"
          />
        </PieChart>
      </ChartContainer>
    );
  }
  const decorations = (
    <>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
      <YAxis tickLine={false} axisLine={false} tickFormatter={compact} width="auto" />
      <ChartTooltip content={<ChartTooltipContent formatValue={formatValue} />} />
      {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
    </>
  );
  const stackId = stacked ? "stack" : undefined;
  switch (kind) {
    case "bar": {
      return (
        <ChartContainer config={config} className={className}>
          <BarChart data={data} accessibilityLayer>
            {decorations}
            {series.map((entry, index) => (
              <Bar
                key={entry.key}
                dataKey={dataKeyOf(index)}
                fill={`var(--color-${dataKeyOf(index)})`}
                radius={stacked ? 0 : 4}
                stackId={stackId}
              />
            ))}
          </BarChart>
        </ChartContainer>
      );
    }
    case "line": {
      return (
        <ChartContainer config={config} className={className}>
          <LineChart data={data} accessibilityLayer>
            {decorations}
            {series.map((entry, index) => (
              <Line
                key={entry.key}
                dataKey={dataKeyOf(index)}
                stroke={`var(--color-${dataKeyOf(index)})`}
                strokeWidth={2}
                dot={false}
                type="monotone"
              />
            ))}
          </LineChart>
        </ChartContainer>
      );
    }
    case "area": {
      return (
        <ChartContainer config={config} className={className}>
          <AreaChart data={data} accessibilityLayer>
            {decorations}
            {series.map((entry, index) => (
              <Area
                key={entry.key}
                dataKey={dataKeyOf(index)}
                stroke={`var(--color-${dataKeyOf(index)})`}
                fill={`var(--color-${dataKeyOf(index)})`}
                fillOpacity={0.3}
                stackId={stackId}
                type="monotone"
              />
            ))}
          </AreaChart>
        </ChartContainer>
      );
    }
    default: {
      return kind satisfies never;
    }
  }
};
