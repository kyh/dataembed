"use client";

import type { AggregateRecordsQuery } from "@repo/contract/record/aggregate-schema";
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
        formatValue={formatValue}
        kind={kind}
        rows={rows}
        series={series}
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
