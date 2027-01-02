"use client";

import type { RowCell, SpecRows } from "@repo/contract/plugin/spec-rows";
import { numberAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { isText } from "@repo/contract/value/value-schema";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { colorAt } from "@repo/ui/lib/chart-kit";
import { useMemo } from "react";

import {
  BoxChart,
  CartesianChart,
  HeatmapChart,
  HistogramChart,
  RangeChart,
  ScatterChart,
  TimelineChart,
  WaterfallChart,
} from "#/components/charts/lazy-charts.tsx";
import { NO_VALUE } from "#/components/charts/measure-text.ts";

import { formatsOf } from "./spec-format.ts";
import {
  cellColorOf,
  chartWithRows,
  labelOf,
  Notice,
  RowsFrame,
  valuesOf,
} from "./spec-rows-frame.tsx";
import { useChartHeight } from "./spec-split.tsx";
import { useBoundRows } from "./use-bound-rows.ts";

const TimeSeriesChart = ({
  node,
  previous,
  rows,
}: {
  node: UiNodeOf<"timeSeries">;
  previous: SpecRows | null;
  rows: SpecRows;
}) => {
  const height = useChartHeight();
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const table = useMemo(() => {
    const categories = rows.rows.map((row) => textAt(row, node.x));
    const forecastAt = node.forecastFrom === undefined ? -1 : categories.indexOf(node.forecastFrom);
    const [first] = node.series;

    return {
      categories,
      forecastFrom: forecastAt === -1 ? undefined : forecastAt,
      previous:
        previous === null || node.previous === undefined || first === undefined
          ? undefined
          : {
              label: `${labelOf(first)}, period before`,
              values: categories.map((_, at) => {
                const row = previous.rows[at];

                return row === undefined || node.previous === undefined
                  ? null
                  : numberAt(row, node.previous.column);
              }),
            },
      series: node.series.map((entry) => ({
        label: labelOf(entry),
        values: valuesOf(rows, entry.column),
      })),
    };
  }, [node, previous, rows]);

  return (
    <CartesianChart
      ariaLabel={node.series.map(labelOf).join(", ")}
      categories={table.categories}
      forecastFrom={table.forecastFrom}
      format={format}
      formatTick={formatTick}
      height={height}
      kind={node.kind ?? "line"}
      previous={table.previous}
      references={node.references}
      series={table.series}
      stacked={node.stacked}
    />
  );
};

const NO_ROWS: ReadState<SpecRows | null> = { data: null, kind: "ready" };

export const SpecTimeSeries = ({ node }: { node: UiNodeOf<"timeSeries"> }) => {
  const read = useBoundRows(node.data);
  const before = useBoundRows(node.previous?.data ?? node.data);
  const previous = node.previous === undefined ? NO_ROWS : before;

  return (
    <RowsFrame empty={node.empty} read={read}>
      {(rows) => (
        <TimeSeriesChart
          node={node}
          previous={previous.kind === "ready" ? previous.data : null}
          rows={rows}
        />
      )}
    </RowsFrame>
  );
};

const SmallMultiples = ({ node, rows }: { node: UiNodeOf<"smallMultiples">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const panels = useMemo(() => {
    const categories = [...new Set(rows.rows.map((row) => textAt(row, node.x)))];
    const groups = [...new Set(rows.rows.map((row) => textAt(row, node.by)))];

    return {
      categories,
      max: Math.max(0, ...valuesOf(rows, node.y).map((value) => value ?? 0)),
      min: Math.min(0, ...valuesOf(rows, node.y).map((value) => value ?? 0)),
      panels: groups.map((group, index) => ({
        group,
        series: [
          {
            color: colorAt(index),
            label: group,
            values: categories.map((category) => {
              const row = rows.rows.find(
                (candidate) =>
                  textAt(candidate, node.by) === group && textAt(candidate, node.x) === category,
              );

              return row === undefined ? null : numberAt(row, node.y);
            }),
          },
        ],
      })),
    };
  }, [node, rows]);

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
      {panels.panels.map((panel) => (
        <div key={panel.group} className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-xs font-medium">{panel.group}</span>
          <CartesianChart
            ariaLabel={panel.group}
            categories={panels.categories}
            format={format}
            formatTick={formatTick}
            height={120}
            kind={node.kind ?? "area"}
            max={panels.max}
            min={panels.min}
            series={panel.series}
          />
        </div>
      ))}
    </div>
  );
};

export const SpecSmallMultiples = chartWithRows(SmallMultiples);

const timeOf = (cell: RowCell | undefined) => {
  if (cell === undefined || cell === null || !isText(cell) || cell === "") {
    return null;
  }

  const time = Date.parse(cell.length === 10 ? `${cell}T00:00:00Z` : cell);

  return Number.isFinite(time) ? time : null;
};

const Timeline = ({ node, rows }: { node: UiNodeOf<"timeline">; rows: SpecRows }) => {
  const table = useMemo(() => {
    const spans = rows.rows.flatMap((row) => {
      const start = timeOf(row[node.start]);
      const end = timeOf(row[node.end]);

      return start === null || end === null
        ? []
        : [
            {
              end,
              label: node.label === undefined ? null : textAt(row, node.label),
              lane: textAt(row, node.lane),
              start,
              status: node.status === undefined ? null : textAt(row, node.status) || null,
            },
          ];
    });

    const colors = Object.fromEntries(
      spans.flatMap((span) => {
        const fill =
          span.status === null || node.status === undefined
            ? undefined
            : cellColorOf(rows, node.status, span.status);

        return span.status === null || fill === undefined ? [] : [[span.status, fill]];
      }),
    );

    return { colors, spans };
  }, [node, rows]);

  return table.spans.length === 0 ? (
    <Notice>{node.empty ?? "No dates to place"}</Notice>
  ) : (
    <TimelineChart ariaLabel="Timeline" colors={table.colors} spans={table.spans} />
  );
};

export const SpecTimeline = chartWithRows(Timeline);

const Bars = ({ node, rows }: { node: UiNodeOf<"bars">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const table = useMemo(() => {
    const categories = rows.rows.map((row) => textAt(row, node.category));
    const ownColors = node.series.length === 1 && rows.options[node.category] !== undefined;

    return {
      categories,
      series: node.series.map((entry) => ({
        colors: ownColors
          ? rows.rows.map((row) => cellColorOf(rows, node.category, row[node.category] ?? null))
          : undefined,
        label: labelOf(entry),
        values: valuesOf(rows, entry.column),
      })),
    };
  }, [node, rows]);

  return (
    <CartesianChart
      ariaLabel={node.series.map(labelOf).join(", ")}
      categories={table.categories}
      format={format}
      formatTick={formatTick}
      kind="bar"
      orientation={node.orientation ?? "horizontal"}
      series={table.series}
      stacked={node.stacked}
    />
  );
};

export const SpecBars = chartWithRows(Bars);

const rangesOf = (
  rows: SpecRows,
  category: string,
  low: string,
  high: string,
  value: string | undefined,
) =>
  rows.rows.flatMap((row) => {
    const [from, to] = [numberAt(row, low), numberAt(row, high)];

    return from === null || to === null
      ? []
      : [
          {
            category: textAt(row, category),
            high: to,
            low: from,
            value: value === undefined ? null : numberAt(row, value),
          },
        ];
  });

export const SpecRanges = chartWithRows<UiNodeOf<"dumbbell"> | UiNodeOf<"intervals">>(
  ({ node, rows }) => {
    const { format, formatTick } = formatsOf(node.format, node.currency);
    const dumbbell = node.type === "dumbbell";

    const labels: [string, string] = dumbbell
      ? [labelOf(node.from), labelOf(node.to)]
      : [`${node.low} to ${node.high}`, node.value ?? "Value"];

    const ranges = dumbbell
      ? rangesOf(rows, node.category, node.from.column, node.to.column, undefined)
      : rangesOf(rows, node.category, node.low, node.high, node.value);

    return (
      <RangeChart
        ariaLabel={labels.join(" and ")}
        format={format}
        formatTick={formatTick}
        labels={labels}
        look={dumbbell ? "dumbbell" : "band"}
        ranges={ranges}
      />
    );
  },
);

const Distribution = ({ node, rows }: { node: UiNodeOf<"distribution">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const values = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const value = numberAt(row, node.value);

        return value === null
          ? []
          : [{ group: node.by === undefined ? node.value : textAt(row, node.by), value }];
      }),
    [node, rows],
  );

  return node.kind === "box" ? (
    <BoxChart ariaLabel={node.value} format={format} formatTick={formatTick} values={values} />
  ) : (
    <HistogramChart
      ariaLabel={node.value}
      bins={node.bins}
      format={format}
      formatTick={formatTick}
      values={values}
    />
  );
};

export const SpecDistribution = chartWithRows(Distribution);

const Waterfall = ({ node, rows }: { node: UiNodeOf<"waterfall">; rows: SpecRows }) => {
  const height = useChartHeight();
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const steps = useMemo(
    () =>
      rows.rows.map((row) => ({
        label: textAt(row, node.category) || NO_VALUE,
        value: numberAt(row, node.value) ?? 0,
      })),
    [node, rows],
  );

  return (
    <WaterfallChart
      ariaLabel={node.value}
      format={format}
      formatTick={formatTick}
      height={height}
      steps={steps}
      total={node.total}
    />
  );
};

export const SpecWaterfall = chartWithRows(Waterfall);

const Scatter = ({ node, rows }: { node: UiNodeOf<"scatter">; rows: SpecRows }) => {
  const height = useChartHeight();

  const points = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const [x, y] = [numberAt(row, node.x.column), numberAt(row, node.y.column)];

        return x === null || y === null
          ? []
          : [
              {
                group: node.by === undefined ? null : textAt(row, node.by) || NO_VALUE,
                label: node.label === undefined ? null : textAt(row, node.label),
                size: node.size === undefined ? null : numberAt(row, node.size),
                x,
                y,
              },
            ];
      }),
    [node, rows],
  );

  const axes = useMemo(
    () => ({
      x: { ...formatsOf(node.xFormat, undefined), label: labelOf(node.x) },
      y: { ...formatsOf(node.yFormat, undefined), label: labelOf(node.y) },
    }),
    [node],
  );

  return (
    <ScatterChart
      ariaLabel={`${axes.y.label} by ${axes.x.label}`}
      height={height}
      points={points}
      trend={node.trend}
      x={axes.x}
      y={axes.y}
    />
  );
};

export const SpecScatter = chartWithRows(Scatter);

const Heatmap = ({ node, rows }: { node: UiNodeOf<"heatmap">; rows: SpecRows }) => {
  const table = useMemo(
    () => ({
      cells: rows.rows.map((row) => ({
        value: numberAt(row, node.value) ?? 0,
        x: textAt(row, node.x) || NO_VALUE,
        y: textAt(row, node.y) || NO_VALUE,
      })),
      xs: [...new Set(rows.rows.map((row) => textAt(row, node.x) || NO_VALUE))],
      ys: [...new Set(rows.rows.map((row) => textAt(row, node.y) || NO_VALUE))],
    }),
    [node, rows],
  );

  return (
    <HeatmapChart
      ariaLabel={node.value}
      cells={table.cells}
      format={formatsOf(node.format, node.currency).format}
      xs={table.xs}
      ys={table.ys}
    />
  );
};

export const SpecHeatmap = chartWithRows(Heatmap);
