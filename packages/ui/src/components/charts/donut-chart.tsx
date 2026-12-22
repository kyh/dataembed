"use client";

import { defineChart } from "@tanstack/charts";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { Chart } from "@tanstack/charts/react";
import { cn } from "cn";
import { useMemo } from "react";

import type { FormatNumber } from "../../lib/chart-kit.ts";
import { CHART_THEME, colorAt, datumTooltip, percentOf } from "../../lib/chart-kit.ts";
import { ChartLegend } from "./chart-legend.tsx";

/** A category's part: its label, value and, from a select option, its own color. */
export interface ChartPart {
  color?: string;
  label: string;
  value: number;
}

/**
 * Parts of a whole as a ring with a legend of each part's share; with `total`, the sum sits in the
 * middle under that label.
 */
export const DonutChart = ({
  ariaLabel,
  className,
  format,
  parts,
  total,
}: {
  ariaLabel: string;
  className?: string;
  format: FormatNumber;
  parts: readonly ChartPart[];
  total?: string;
}) => {
  const colored = useMemo(
    () => parts.map((part, index) => ({ ...part, color: part.color ?? colorAt(index) })),
    [parts],
  );

  const sum = colored.reduce((all, part) => all + Math.max(part.value, 0), 0);

  const definition = useMemo(
    () =>
      defineChart({
        guides: false,
        marks: [
          polar({
            inset: 4,
            marks: [
              radialArc(
                pie(
                  colored.filter((part) => part.value > 0),
                  { gapAngle: 0.02, value: "value" },
                ),
                {
                  cornerRadius: 3,
                  fill: (slice) => slice.color,
                  innerRadius: ({ radius }) => radius * 0.62,
                  key: "label",
                },
              ),
            ],
            scales: { angle: null, radius: null },
          }),
        ],
        scales: { x: null, y: null },
        theme: CHART_THEME,
        tooltip: datumTooltip<(typeof colored)[number]>((part) => ({
          color: part.color,
          rows: [
            { label: "Value", value: format(part.value) },
            { label: "Share", value: percentOf(part.value, sum) },
          ],
          title: part.label,
        })),
      }),
    [colored, format, sum],
  );

  return (
    <div className={cn("flex flex-wrap items-center gap-4", className)}>
      <div className="relative size-40 shrink-0">
        <Chart ariaLabel={ariaLabel} definition={definition} height={160} width={160} />
        {total === undefined ? null : (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-lg font-semibold tabular-nums">{format(sum)}</span>
            <span className="text-xs text-muted-foreground">{total}</span>
          </div>
        )}
      </div>
      <ChartLegend
        className="min-w-32 flex-1 flex-col flex-nowrap"
        items={colored.map((part) => ({
          color: part.color,
          label: `${part.label} · ${percentOf(part.value, sum)}`,
        }))}
      />
    </div>
  );
};
