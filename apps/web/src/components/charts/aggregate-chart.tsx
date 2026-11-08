"use client";

import { cn } from "cn";
import { Skeleton } from "@repo/ui/components/skeleton";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type {
  AggregateGrouping,
  AggregateMeasure,
  AggregateResult,
} from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import { aggregateSeries, aggregateTitle } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import type { AggregateChartProps } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";

import { measureText } from "./measure-text";
import { SeriesChart } from "./series-chart";
import { useAggregate } from "./use-aggregate";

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

/** The host's `AggregateChart`: reads the aggregate as the viewer and charts it. */
export const AggregateChart = ({ className, empty, input, kind = "bar" }: AggregateChartProps) => {
  const aggregate = useAggregate(input);
  switch (aggregate.status) {
    case "pending": {
      return <Skeleton className={cn("aspect-video w-full", className)} />;
    }
    case "unavailable": {
      return <p className="text-sm text-muted-foreground">{aggregate.reason}</p>;
    }
    case "ready": {
      return (
        <AggregateResultChart
          attributes={aggregate.attributes}
          className={className}
          empty={empty}
          groupBy={aggregate.input.groupBy}
          kind={kind}
          measures={aggregate.input.measures}
          result={aggregate.result}
        />
      );
    }
    default: {
      return aggregate satisfies never;
    }
  }
};
