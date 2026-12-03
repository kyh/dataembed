"use client";

import { findRef } from "@repo/contract/field/field-ref";
import type { Field, SelectOptionColor } from "@repo/contract/field/field-schema";
import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import type {
  AggregateMeasure,
  AggregateRecordsQuery,
} from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import { aggregateSeries, aggregateTitle } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { useHost } from "@repo/plugin-sdk/app";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";

import { ReadFallback } from "#/components/app/read-fallback.tsx";

import { measureText } from "./measure-text.ts";
import { SeriesChart } from "./series-chart.tsx";
import type { Aggregate } from "./use-aggregate.ts";
import { useAggregate } from "./use-aggregate.ts";

interface AggregateChartProps {
  className?: string;
  /** Shown when no record matches. */
  empty?: string;
  /** The first grouping is the axis or the slices; a second stacks the first measure into series. */
  input: AggregateRecordsQuery;
  /** Default bar. */
  kind?: ChartKind;
}

const OPTION_FILLS = {
  amber: "var(--dot-amber)",
  blue: "var(--dot-blue)",
  gray: "color-mix(in oklab, var(--muted-foreground) 60%, transparent)",
  green: "var(--dot-green)",
  indigo: "var(--dot-indigo)",
  orange: "var(--dot-orange)",
  pink: "var(--dot-pink)",
  purple: "var(--dot-purple)",
  red: "var(--dot-red)",
  teal: "var(--dot-teal)",
} satisfies Record<SelectOptionColor, string>;

const filled = <T extends { color: SelectOptionColor | null }>({ color, ...entry }: T) =>
  color === null ? entry : { ...entry, color: OPTION_FILLS[color] };

const SHORT = { maximumFractionDigits: 1, notation: "compact" } satisfies Intl.NumberFormatOptions;

const axisTick = (measure: AggregateMeasure | undefined, fields: readonly Field[]) => {
  const field =
    measure === undefined || measure.fn === "count" ? null : findRef(fields, measure.field);

  const short = new Intl.NumberFormat(
    undefined,
    field?.type === "currency"
      ? { ...SHORT, currency: field.config.currency ?? DEFAULT_CURRENCY, style: "currency" }
      : SHORT,
  );

  return (value: number) => short.format(value);
};

interface AggregateResultChartProps {
  aggregate: Aggregate;
  className?: string;
  empty?: string;
  kind: ChartKind;
}

/**
 * What `records.aggregate` answered, as a chart: a skeleton or the reason until it's ready, `empty`
 * when no group matched, and a note when more groups matched than it read.
 */
export const AggregateResultChart = ({
  aggregate,
  className,
  empty,
  kind,
}: AggregateResultChartProps) => {
  const { format } = useHost().fields;

  if (aggregate.kind !== "ready") {
    return (
      <ReadFallback
        read={aggregate}
        loading={<Skeleton className={cn("aspect-video w-full", className)} />}
      />
    );
  }

  const {
    fields,
    input: { groupBy, measures, sort },
    result,
  } = aggregate.data;

  const { rows, series, truncated } = aggregateSeries(result, {
    fields,
    format,
    groupBy,
    measures,
    sort,
  });

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty ?? "No records to chart"}</p>;
  }

  const [first] = measures;
  const oneMeasure = first !== undefined && (measures.length === 1 || groupBy.length > 1);

  const formatValue = (value: number) =>
    oneMeasure ? measureText(first, fields, value, format) : formatNumberCellValue(value);

  return (
    <figure
      aria-label={aggregateTitle({ groupBy, measures }, fields)}
      className="flex flex-1 flex-col gap-2"
    >
      <SeriesChart
        className={className}
        formatTick={axisTick(oneMeasure ? first : undefined, fields)}
        formatValue={formatValue}
        kind={kind}
        rows={rows.map(filled)}
        series={series.map(filled)}
        stacked={groupBy.length > 1}
      />
      {truncated ? (
        <figcaption className="text-xs text-muted-foreground">
          More groups match than the chart shows.
        </figcaption>
      ) : null}
    </figure>
  );
};

/** Reads the aggregate as the viewer and charts it. */
export const AggregateChart = ({ input, kind = "bar", ...props }: AggregateChartProps) => (
  <AggregateResultChart aggregate={useAggregate(input)} kind={kind} {...props} />
);
