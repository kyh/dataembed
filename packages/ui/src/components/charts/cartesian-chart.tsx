"use client";

import type { ChartMark, ChartPoint } from "@tanstack/charts";
import { areaY, barX, barY, defineChart, group, lineY, ruleX, ruleY } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { cn } from "cn";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_THEME, colorAt, TOOLTIP_CLASS } from "../../lib/chart-kit.ts";
import { ChartLegend } from "./chart-legend.tsx";

type CartesianKind = "area" | "bar" | "line";

/** One series: a value per category, in the categories' order. */
export interface CartesianSeries {
  /** A CSS color; default the theme's next chart color. */
  color?: string;
  /** A bar's own color by its category (a select option's), for a chart of one series. */
  colors?: readonly (string | undefined)[];
  label: string;
  values: readonly (number | null)[];
}

interface CartesianChartProps {
  ariaLabel: string;
  categories: readonly string[];
  className?: string;
  /** From this category's index on, the values are still coming in: drawn dashed or faint. */
  forecastFrom?: number;
  format: FormatNumber;
  formatTick: FormatNumber;
  height?: number;
  kind: CartesianKind;
  /** `compact` is a sparkline: no axes, legend or tooltip. */
  size?: "compact" | "default";
  /** The value axis's top, shared by charts set side by side; default the largest value. */
  max?: number;
  /** The value axis's bottom, beside a `max`: below zero when values are; default 0. */
  min?: number;
  /** Bars only: horizontal lays categories down the side. */
  orientation?: "horizontal" | "vertical";
  /** The first series over the period before, drawn faint behind it. */
  previous?: { label: string; values: readonly (number | null)[] };
  /** Lines across the value axis: a target, a limit. */
  references?: readonly { label: string; value: number }[];
  series: readonly CartesianSeries[];
  /** Bars and areas stack. */
  stacked?: boolean;
}

interface Datum {
  category: string;
  color: string;
  faint: boolean;
  series: string;
  value: number;
}

const NO_REFERENCES: readonly { label: string; value: number }[] = [];

const PREVIOUS_COLOR = "color-mix(in oklab, var(--muted-foreground) 55%, transparent)";

const FAINT = (color: string) => `color-mix(in oklab, ${color} 40%, transparent)`;

const datumsOf = (
  categories: readonly string[],
  entry: CartesianSeries,
  color: string,
  forecastFrom: number | undefined,
) =>
  categories.flatMap((category, at) => {
    const value = entry.values[at];

    return value === null || value === undefined
      ? []
      : [
          {
            category,
            color: entry.colors?.[at] ?? color,
            faint: forecastFrom !== undefined && at >= forecastFrom,
            series: entry.label,
            value,
          } satisfies Datum,
        ];
  });

const tooltipOf = (format: FormatNumber, groupBy: "x" | "y") => ({
  className: TOOLTIP_CLASS,
  content: (points: readonly ChartPoint<Datum>[]) => ({
    rows: points.map(({ datum }) => ({
      color: datum.color,
      label: datum.series,
      value: format(datum.value),
    })),
    title: points[0]?.datum.category ?? "",
  }),
  placement: groupBy === "x" ? (["top", "right", "left"] as const) : (["right", "left"] as const),
  use: tooltip,
});

const lineMarks = (
  rows: readonly Datum[],
  kind: "area" | "line",
  stacked: boolean,
  forecastFrom: number | undefined,
  categories: readonly string[],
) => {
  const solid = rows.filter((row) => !row.faint);
  const handoff = forecastFrom === undefined ? undefined : categories[forecastFrom - 1];
  const dashed = rows.filter((row) => row.faint || row.category === handoff);

  const strokes = [
    lineY(solid, {
      color: "series",
      stroke: (datum) => datum.color,
      strokeWidth: 2,
      x: "category",
      y: "value",
      z: "series",
    }),
    ...(dashed.length > 1
      ? [
          lineY(dashed, {
            color: "series",
            stroke: (datum) => datum.color,
            strokeDasharray: "4 4",
            strokeWidth: 2,
            x: "category",
            y: "value",
            z: "series",
          }),
        ]
      : []),
  ];

  if (kind === "line" || stacked) {
    return kind === "line"
      ? strokes
      : [
          areaY(rows, {
            color: "series",
            fill: (datum) => datum.color,
            fillOpacity: 0.7,
            x: "category",
            y: "value",
            z: "series",
          }),
        ];
  }

  return [
    areaY(rows, {
      color: "series",
      fill: (datum) => datum.color,
      fillOpacity: 0.12,
      x: "category",
      y1: 0,
      y2: "value",
      z: "series",
    }),
    ...strokes,
  ];
};

/**
 * Numbers by category, or over time, as bars, lines or areas: grouped or stacked series, the
 * period before as a faint line, target lines, and the values still coming in drawn dashed. A
 * tooltip lists every series at the hovered category; several series get a legend.
 */
export const CartesianChart = ({
  ariaLabel,
  categories,
  className,
  forecastFrom,
  format,
  formatTick,
  height = 240,
  kind,
  max,
  min = 0,
  orientation = "vertical",
  previous,
  references = NO_REFERENCES,
  series,
  size = "default",
  stacked = false,
}: CartesianChartProps) => {
  const compact = size === "compact";
  const horizontal = kind === "bar" && orientation === "horizontal";

  const legend = [
    ...series.map((entry, index) => ({ color: entry.color ?? colorAt(index), label: entry.label })),
    ...(previous === undefined
      ? []
      : [{ color: PREVIOUS_COLOR, dashed: true, label: previous.label }]),
    ...references.map((reference) => ({
      color: "var(--foreground)",
      dashed: true,
      label: `${reference.label} ${format(reference.value)}`,
    })),
  ];

  const definition = useMemo(() => {
    const rows = series.flatMap((entry, index) =>
      datumsOf(categories, entry, entry.color ?? colorAt(index), forecastFrom),
    );

    const before =
      previous === undefined
        ? []
        : datumsOf(
            categories,
            { label: previous.label, values: previous.values },
            PREVIOUS_COLOR,
            undefined,
          );

    const barFill = (datum: Datum) => (datum.faint ? FAINT(datum.color) : datum.color);
    const layout = series.length > 1 && !stacked ? group({ padding: 0.1 }) : undefined;

    const bars = horizontal
      ? barX(rows, {
          color: "series",
          fill: barFill,
          layout,
          maxThickness: 28,
          radius: { end: 4 },
          x: "value",
          y: "category",
          z: "series",
        })
      : barY(rows, {
          color: "series",
          fill: barFill,
          layout,
          maxThickness: 48,
          radius: { end: 4 },
          x: "category",
          y: "value",
          z: "series",
        });

    const marks: ChartMark<Datum>[] = [
      ...(before.length > 0
        ? [
            lineY(before, {
              stroke: PREVIOUS_COLOR,
              strokeDasharray: "2 3",
              strokeWidth: 1.5,
              x: "category",
              y: "value",
            }),
          ]
        : []),
      ...(kind === "bar" ? [bars] : lineMarks(rows, kind, stacked, forecastFrom, categories)),
    ];

    const rules = references.map((reference) =>
      horizontal
        ? ruleX([reference.value], { strokeDasharray: "4 3", strokeOpacity: 0.6 })
        : ruleY([reference.value], { strokeDasharray: "4 3", strokeOpacity: 0.6 }),
    );

    const valueScale = {
      axis: compact
        ? (false as const)
        : { line: false, ticks: { count: height < 200 ? 3 : 5, format: formatTick, size: 0 } },
      grid: !compact,
      nice: true,
      scale: max === undefined ? scaleLinear : scaleLinear().domain([min, max]),
    };

    const categoryScale = {
      axis: compact ? (false as const) : { line: true, ticks: { size: 0 } },
      scale:
        kind === "bar"
          ? scaleBand().domain(categories).padding(0.25)
          : scalePoint().domain(categories).padding(0.05),
    };

    return defineChart({
      focus: horizontal ? "group-y" : "group-x",
      guides: !compact,
      keyboard: !compact,
      margin: compact ? 2 : undefined,
      marks: [...marks, ...rules],
      maxFocusDistance: Number.POSITIVE_INFINITY,
      scales: horizontal
        ? { x: valueScale, y: categoryScale }
        : { x: categoryScale, y: valueScale },
      theme: CHART_THEME,
      tooltip: compact ? undefined : tooltipOf(format, horizontal ? "y" : "x"),
    });
  }, [
    categories,
    compact,
    forecastFrom,
    format,
    formatTick,
    height,
    horizontal,
    kind,
    max,
    min,
    previous,
    references,
    series,
    stacked,
  ]);

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      <Chart
        ariaLabel={ariaLabel}
        className="text-xs"
        definition={definition}
        height={horizontal ? Math.max(height, categories.length * 28 + 32) : height}
      />
      {compact || legend.length < 2 ? null : <ChartLegend items={legend} />}
    </div>
  );
};
