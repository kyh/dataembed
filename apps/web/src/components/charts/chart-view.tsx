"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { chartOptions, ChartOptions } from "@repo/bundled-plugins/core/core-views";
import { CHART_GROUP_TYPES, CHART_MEASURE_TYPES } from "@repo/bundled-plugins/core/core-views";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type {
  AggregateFunction,
  AggregateMeasure,
  TimeBucket,
} from "@repo/contract/record/aggregate-schema";
import {
  AGGREGATE_FUNCTIONS,
  isGroupable,
  isMeasurable,
  TIME_BUCKETS,
} from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import { CHART_KINDS } from "@repo/contract/record/aggregate-series";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";

import { AggregateChart } from "./aggregate-chart";

type ChartViewProps = ViewTypeProps<typeof chartOptions>;

const KIND_LABELS: Record<ChartKind, string> = {
  area: "Area",
  bar: "Bar",
  line: "Line",
  pie: "Pie",
};
const BUCKET_LABELS: Record<TimeBucket, string> = {
  day: "Day",
  month: "Month",
  quarter: "Quarter",
  week: "Week",
  year: "Year",
};
const FUNCTION_LABELS: Record<AggregateFunction, string> = {
  avg: "Average",
  count: "Count",
  max: "Max",
  min: "Min",
  sum: "Sum",
};

const takes = (types: readonly string[], attribute: Attribute) => types.includes(attribute.type);

/** What the pickers offer; a hidden field keeps charting a view that already uses it. */
const canGroupBy = (attribute: Attribute) =>
  takes(CHART_GROUP_TYPES, attribute) && isGroupable(attribute) && !attribute.isHidden;
const canMeasure = (attribute: Attribute) =>
  takes(CHART_MEASURE_TYPES, attribute) && isMeasurable("sum", attribute) && !attribute.isHidden;

/** The measure the chart reads: counting, until its function has a number field to measure. */
const measureOf = (options: ChartOptions, attributes: readonly Attribute[]): AggregateMeasure => {
  const { measure, measureFn } = options;
  if (measureFn === "count") {
    return { fn: "count" };
  }
  const field = attributes.find(
    (attribute) => attribute.id === measure && isMeasurable(measureFn, attribute),
  );
  return field ? { attributeId: field.id, fn: measureFn } : { fn: "count" };
};

interface Choice<T extends string> {
  label: string;
  value: T;
}

/** A toolbar picker: "Label: choice". */
const Picker = <T extends string>({
  choices,
  label,
  onPick,
  value,
}: {
  choices: readonly Choice<T>[];
  label: string;
  onPick: (value: T) => void;
  value: T | null;
}) => {
  const chosen = choices.find((choice) => choice.value === value);
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onPick(next);
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className="min-w-28">
        <SelectValue placeholder={label}>{chosen ? `${label}: ${chosen.label}` : null}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {choices.map((choice) => (
          <SelectItem key={choice.value} value={choice.value}>
            {choice.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

const fieldChoices = (attributes: readonly Attribute[]) =>
  attributes.map((attribute) => ({ label: attribute.label, value: attribute.id }));

/** What a chart whose group-by field is gone shows above the table: a picker for another. */
const MissingGroupBy = ({
  attributes,
  onPick,
}: {
  attributes: readonly Attribute[];
  onPick: (attributeId: string) => void;
}) => {
  const choices = attributes.filter(canGroupBy);
  return (
    <span className="flex flex-wrap items-center gap-2">
      This chart&apos;s group-by field is gone.
      {choices.length > 0 ? (
        <Picker choices={fieldChoices(choices)} label="Group by" onPick={onPick} value={null} />
      ) : (
        <span>Add a field to group by.</span>
      )}
    </span>
  );
};

const Chart = ({
  attributes,
  groupBy,
  Header,
  object,
  onOptionsChange,
  options,
  query,
  Toolbar,
}: ChartViewProps & { groupBy: Attribute; options: ChartOptions }) => {
  const change = (patch: Partial<ChartOptions>) => onOptionsChange({ ...options, ...patch });
  const dated = groupBy.filterVariant === "date";
  const measure = measureOf(options, attributes);
  const measurable = attributes.filter(canMeasure);
  return (
    <>
      <Header />
      <Toolbar>
        <Picker
          choices={CHART_KINDS.map((kind) => ({ label: KIND_LABELS[kind], value: kind }))}
          label="Chart"
          onPick={(kind) => change({ kind })}
          value={options.kind}
        />
        <Picker
          choices={fieldChoices(
            attributes.filter((attribute) => attribute === groupBy || canGroupBy(attribute)),
          )}
          label="Group by"
          onPick={(groupById) => change({ groupBy: groupById })}
          value={groupBy.id}
        />
        {dated ? (
          <Picker
            choices={TIME_BUCKETS.map((bucket) => ({
              label: BUCKET_LABELS[bucket],
              value: bucket,
            }))}
            label="By"
            onPick={(bucket) => change({ bucket })}
            value={options.bucket}
          />
        ) : null}
        <Picker
          choices={AGGREGATE_FUNCTIONS.filter((fn) => fn === "count" || measurable.length > 0).map(
            (fn) => ({ label: FUNCTION_LABELS[fn], value: fn }),
          )}
          label="Measure"
          onPick={(measureFn) =>
            change({
              measure:
                measureFn === "count" ||
                measurable.some((attribute) => attribute.id === options.measure)
                  ? options.measure
                  : measurable[0]?.id,
              measureFn,
            })
          }
          value={measure.fn}
        />
        {measure.fn === "count" ? null : (
          <Picker
            choices={fieldChoices(measurable)}
            label="Of"
            onPick={(measureId) => change({ measure: measureId })}
            value={measure.attributeId}
          />
        )}
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <AggregateChart
          className="aspect-auto h-[min(28rem,60vh)] w-full"
          empty={`No ${object.labelPlural.toLowerCase()} match`}
          input={{
            filter: query.filter,
            groupBy: [{ attributeId: groupBy.id, bucket: dated ? options.bucket : undefined }],
            measures: [measure],
            object: object.slug,
            search: query.search,
            timeZone: query.timeZone,
          }}
          kind={options.kind}
        />
      </div>
    </>
  );
};

/**
 * The chart view: the records the view's filters and search match, counted or measured by the
 * source per value of a field (a date's per period), as a bar, line, area or pie chart. Without
 * its group-by field it shows the table, with a picker for another.
 */
export const ChartView = (props: ChartViewProps) => {
  const { attributes, onOptionsChange, options, Original } = props;
  const groupBy =
    options === null
      ? undefined
      : attributes.find((attribute) => attribute.id === options.groupBy && isGroupable(attribute));
  if (options === null || groupBy === undefined) {
    return (
      <Original
        notice={
          <MissingGroupBy
            attributes={attributes}
            onPick={(groupById) => onOptionsChange({ ...options, groupBy: groupById })}
          />
        }
      />
    );
  }
  return <Chart {...props} groupBy={groupBy} options={options} />;
};
