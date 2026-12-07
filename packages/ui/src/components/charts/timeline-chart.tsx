"use client";

import { barX, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { useMemo } from "react";

import { CHART_THEME, colorAt, datumTooltip } from "../../lib/chart-kit.ts";
import { ChartLegend } from "./chart-legend.tsx";

/** A span of time in a lane: dates as milliseconds since the epoch. */
export interface ChartSpan {
  end: number;
  label: string | null;
  lane: string;
  start: number;
  status: string | null;
}

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const FULL_DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });
const DAY_MS = 86_400_000;

const statusColorOf = (
  status: string | null,
  statuses: readonly string[],
  colors: Readonly<Record<string, string>> | undefined,
) => (status === null ? colorAt(0) : (colors?.[status] ?? colorAt(statuses.indexOf(status))));

/** Spans of time in lanes, colored by status, on a shared date axis. */
export const TimelineChart = ({
  ariaLabel,
  colors,
  spans,
}: {
  ariaLabel: string;
  /** A status's own color (a select option's). */
  colors?: Readonly<Record<string, string>>;
  spans: readonly ChartSpan[];
}) => {
  const statuses = useMemo(
    () => [...new Set(spans.flatMap((span) => (span.status === null ? [] : [span.status])))],
    [spans],
  );

  const lanes = useMemo(() => [...new Set(spans.map((span) => span.lane))], [spans]);

  const colorOf = (status: string | null) => statusColorOf(status, statuses, colors);

  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barX(spans, {
            fill: (span) => statusColorOf(span.status, statuses, colors),
            maxThickness: 18,
            radius: 4,
            x1: "start",
            x2: (span) => Math.max(span.end, span.start + DAY_MS / 2),
            y: "lane",
          }),
        ],
        scales: {
          x: {
            axis: { line: false, ticks: { format: (at: number) => DAY.format(at), size: 0 } },
            grid: true,
            scale: scaleLinear,
          },
          y: {
            axis: { line: false, ticks: { size: 0 } },
            scale: scaleBand().domain(lanes).padding(0.2),
          },
        },
        theme: CHART_THEME,
        tooltip: datumTooltip<ChartSpan>((span) => ({
          color: statusColorOf(span.status, statuses, colors),
          rows: [
            { label: "From", value: FULL_DAY.format(span.start) },
            { label: "To", value: FULL_DAY.format(span.end) },
            ...(span.status === null ? [] : [{ label: "Status", value: span.status }]),
          ],
          title: span.label ?? span.lane,
        })),
      }),
    [colors, lanes, spans, statuses],
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Chart
        ariaLabel={ariaLabel}
        className="text-xs"
        definition={definition}
        height={lanes.length * 32 + 36}
      />
      {statuses.length < 2 ? null : (
        <ChartLegend
          items={statuses.map((status) => ({ color: colorOf(status), label: status }))}
        />
      )}
    </div>
  );
};
