"use client";

import { cn } from "cn";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type {
  AggregateGrouping,
  AggregateMeasure,
  AggregateRecordsQuery,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import { aggregateSeries, aggregateTitle } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { useHost } from "@repo/plugin-sdk/app";
import { ReadFallback } from "@/components/app/read-fallback";

import { measureText } from "./measure-text";
import { SeriesChart } from "./series-chart";
import { useAggregate } from "./use-aggregate";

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
  attributes: readonly Attribute[];
  className?: string;
  empty?: string;
  groupBy: readonly AggregateGrouping[];
  kind: ChartKind;
  measures: readonly AggregateMeasure[];
  result: AggregateResult;
}

/**
 * What `records.aggregate` answered for `groupBy` and `measures`, as a chart: `empty` when no
 * group matched, and a note when more groups matched than it read.
 */
export const AggregateResultChart = ({
  attributes,
  className,
  empty,
  groupBy,
  kind,
  measures,
  result,
}: AggregateResultChartProps) => {
  const { format } = useHost().fields;
  const { rows, series, truncated } = aggregateSeries(result, {
    attributes,
    format,
    groupBy,
    measures,
  });
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty ?? "No records to chart"}</p>;
  }
  // The series are one measure's, so its format fits them all, unless each is another measure.
  const [first] = measures;
  const oneMeasure = first !== undefined && (measures.length === 1 || groupBy.length > 1);
  const formatValue = (value: number) =>
    oneMeasure ? measureText(first, attributes, value, format) : formatNumberCellValue(value);
  return (
    <figure
      aria-label={aggregateTitle({ groupBy, measures }, attributes)}
      className="flex flex-col gap-2"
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
export const AggregateChart = ({ className, empty, input, kind = "bar" }: AggregateChartProps) => {
  const aggregate = useAggregate(input);
  if (aggregate.kind !== "ready") {
    return (
      <ReadFallback
        read={aggregate}
        loading={<Skeleton className={cn("aspect-video w-full", className)} />}
      />
    );
  }
  const { attributes, input: parsed, result } = aggregate.data;
  return (
    <AggregateResultChart
      attributes={attributes}
      className={className}
      empty={empty}
      groupBy={parsed.groupBy}
      kind={kind}
      measures={parsed.measures}
      result={result}
    />
  );
};
