"use client";

import { barX, defineChart, dot, rect } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_PALETTE, CHART_THEME, datumTooltip, TOOLTIP_CLASS } from "../../lib/chart-kit.ts";
import { binsOf, quartilesOf } from "../../lib/chart-math.ts";

interface DistributionProps {
  ariaLabel: string;
  format: FormatNumber;
  formatTick: FormatNumber;
  /** One number per row, with its group for boxes. */
  values: readonly { group: string; value: number }[];
}

const COUNT = new Intl.NumberFormat();

/** How values spread: a histogram of how many fall in each of `bins` equal ranges. */
export const HistogramChart = ({
  ariaLabel,
  bins = 12,
  format,
  formatTick,
  height = 240,
  values,
}: DistributionProps & { bins?: number; height?: number }) => {
  const definition = useMemo(() => {
    const counted = binsOf(
      values.map((entry) => entry.value),
      bins,
    );

    return defineChart({
      marks: [
        rect(counted, {
          fill: CHART_PALETTE[0],
          inset: 1,
          radius: [3, 3, 0, 0],
          x1: "from",
          x2: "to",
          y1: () => 0,
          y2: "count",
        }),
      ],
      scales: {
        x: {
          axis: { line: true, ticks: { format: formatTick, size: 0 } },
          scale: scaleLinear,
        },
        y: {
          axis: { line: false, ticks: { format: (count: number) => COUNT.format(count), size: 0 } },
          grid: true,
          nice: true,
          scale: scaleLinear,
        },
      },
      theme: CHART_THEME,
      tooltip: datumTooltip<(typeof counted)[number]>((bin) => ({
        rows: [{ label: "Rows", value: COUNT.format(bin.count) }],
        title: `${format(bin.from)} – ${format(bin.to)}`,
      })),
    });
  }, [bins, format, formatTick, values]);

  return (
    <Chart ariaLabel={ariaLabel} className="text-xs" definition={definition} height={height} />
  );
};

/** How values spread per group: a box from the lower to the upper quartile, whiskers to the extremes, a dot at the median. */
export const BoxChart = ({ ariaLabel, format, formatTick, values }: DistributionProps) => {
  const definition = useMemo(() => {
    const groups = [...new Set(values.map((entry) => entry.group))];

    const boxes = groups.flatMap((group) => {
      const quartiles = quartilesOf(
        values.filter((entry) => entry.group === group).map((entry) => entry.value),
      );

      return quartiles === null ? [] : [{ group, ...quartiles }];
    });

    return defineChart({
      focus: "group-y",
      marks: [
        barX(boxes, {
          fill: "var(--muted-foreground)",
          fillOpacity: 0.5,
          maxThickness: 1.5,
          x1: "min",
          x2: "max",
          y: "group",
        }),
        barX(boxes, {
          fill: CHART_PALETTE[0],
          fillOpacity: 0.35,
          maxThickness: 16,
          radius: 3,
          stroke: CHART_PALETTE[0],
          strokeWidth: 1,
          x1: "q1",
          x2: "q3",
          y: "group",
        }),
        dot(boxes, {
          fill: CHART_PALETTE[0],
          r: 3.5,
          stroke: "var(--background)",
          strokeWidth: 1.5,
          x: "median",
          y: "group",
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
          scale: scalePoint().domain(groups).padding(0.5),
        },
      },
      theme: CHART_THEME,
      tooltip: {
        className: TOOLTIP_CLASS,
        content: (points) => {
          const box = boxes.find((entry) => entry.group === points[0]?.yValue);

          return box === undefined
            ? { rows: [] }
            : {
                rows: [
                  { label: "Greatest", value: format(box.max) },
                  { label: "Upper quartile", value: format(box.q3) },
                  { label: "Median", value: format(box.median) },
                  { label: "Lower quartile", value: format(box.q1) },
                  { label: "Least", value: format(box.min) },
                ],
                title: box.group,
              };
        },
        use: tooltip,
      },
    });
  }, [format, formatTick, values]);

  const groupCount = new Set(values.map((entry) => entry.group)).size;

  return (
    <Chart
      ariaLabel={ariaLabel}
      className="text-xs"
      definition={definition}
      height={groupCount * 36 + 36}
    />
  );
};
