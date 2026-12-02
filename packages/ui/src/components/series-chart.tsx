"use client";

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

import type { ChartConfig } from "./chart.tsx";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "./chart.tsx";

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

const colorOf = (index: number) => `var(--chart-${(index % 5) + 1})`;

const UNCOLORED = "color-mix(in oklab, var(--muted-foreground) 35%, transparent)";

const BAR_WIDTH = 56;

const MARGIN = { bottom: 0, left: 0, right: 8, top: 12 };

const dataKeyOf = (index: number) => `s${index}`;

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
  const config: ChartConfig = Object.fromEntries(
    series.map((entry, index) => [
      dataKeyOf(index),
      { color: entry.color ?? colorOf(index), label: entry.label },
    ]),
  );

  const ownColors = series.length === 1 && rows.some((row) => row.color !== undefined);

  const data = rows.map((row) => ({
    ...Object.fromEntries(row.values.map((value, at) => [dataKeyOf(at), value])),
    label: row.label,
  }));

  if (kind === "pie") {
    return (
      <ChartContainer config={config} className={className}>
        <PieChart accessibilityLayer>
          <ChartTooltip content={<ChartTooltipContent formatValue={formatValue} hideLabel />} />
          <Pie
            data={data.map((row, index) => ({
              ...row,
              fill: ownColors ? (rows[index]?.color ?? UNCOLORED) : colorOf(index),
            }))}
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
      <YAxis tickLine={false} axisLine={false} tickFormatter={formatTick} width="auto" />
      <ChartTooltip content={<ChartTooltipContent formatValue={formatValue} />} />
      {series.length > 1 ? <ChartLegend content={<ChartLegendContent />} /> : null}
    </>
  );

  const stackId = stacked ? "stack" : undefined;

  switch (kind) {
    case "bar": {
      return (
        <ChartContainer config={config} className={className}>
          <BarChart
            data={
              ownColors
                ? data.map((row, index) => ({ ...row, fill: rows[index]?.color ?? UNCOLORED }))
                : data
            }
            margin={MARGIN}
            accessibilityLayer
          >
            {decorations}
            {series.map((entry, index) => (
              <Bar
                key={entry.key}
                dataKey={dataKeyOf(index)}
                fill={`var(--color-${dataKeyOf(index)})`}
                maxBarSize={BAR_WIDTH}
                radius={stacked ? 0 : [4, 4, 0, 0]}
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
          <LineChart data={data} margin={MARGIN} accessibilityLayer>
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
          <AreaChart data={data} margin={MARGIN} accessibilityLayer>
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
