"use client";

import type { chartOptions, ChartOptions } from "@repo/bundled-plugins/core-views";
import { CHART_GROUP_TYPES, CHART_MEASURE_TYPES } from "@repo/bundled-plugins/core-views";
import type { Field } from "@repo/contract/field/field-schema";
import type { AggregateMeasure, TimeBucket } from "@repo/contract/record/aggregate-schema";
import {
  AGGREGATE_FUNCTION_LABELS,
  AGGREGATE_FUNCTIONS,
  isGroupable,
  isMeasurable,
  TIME_BUCKETS,
} from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import { CHART_KINDS } from "@repo/contract/record/aggregate-series";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { ItemSelect } from "@repo/ui/components/item-select";

import { AggregateChart } from "./aggregate-chart.tsx";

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

const takes = (types: readonly string[], field: Field) => types.includes(field.type);

const canGroupBy = (field: Field) =>
  takes(CHART_GROUP_TYPES, field) && isGroupable(field) && !field.hidden;

const canMeasure = (field: Field) =>
  takes(CHART_MEASURE_TYPES, field) && isMeasurable("sum", field) && !field.hidden;

const measureOf = (options: ChartOptions, fields: readonly Field[]) => {
  const { measure, measureFn } = options;

  if (measureFn === "count") {
    return { fn: "count" } satisfies AggregateMeasure;
  }

  const field = fields.find(
    (candidate) => candidate.id === measure && isMeasurable(measureFn, candidate),
  );

  return (field ? { field: field.id, fn: measureFn } : { fn: "count" }) satisfies AggregateMeasure;
};

interface Choice<T extends string> {
  label: string;
  value: T;
}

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
    <ItemSelect
      size="sm"
      aria-label={label}
      className="min-w-28"
      items={choices}
      placeholder={label}
      value={value}
      onValueChange={onPick}
    >
      {chosen ? `${label}: ${chosen.label}` : null}
    </ItemSelect>
  );
};

const fieldChoices = (fields: readonly Field[]) =>
  fields.map((field) => ({ label: field.label, value: field.id }));

const MissingGroupBy = ({
  fields,
  onPick,
}: {
  fields: readonly Field[];
  onPick: (fieldId: string) => void;
}) => {
  const choices = fields.filter(canGroupBy);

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
  fields,
  groupBy,
  Header,
  object,
  onOptionsChange,
  options,
  query,
}: ChartViewProps & { groupBy: Field; options: ChartOptions }) => {
  const change = (patch: Partial<ChartOptions>) => {
    onOptionsChange({ ...options, ...patch });
  };

  const dated = groupBy.filterVariant === "date";
  const measure = measureOf(options, fields);
  const measurable = fields.filter(canMeasure);

  return (
    <>
      <Header>
        <Picker
          choices={CHART_KINDS.map((kind) => ({ label: KIND_LABELS[kind], value: kind }))}
          label="Chart"
          onPick={(kind) => {
            change({ kind });
          }}
          value={options.kind}
        />
        <Picker
          choices={fieldChoices(fields.filter((field) => field === groupBy || canGroupBy(field)))}
          label="Group by"
          onPick={(groupById) => {
            change({ groupBy: groupById });
          }}
          value={groupBy.id}
        />
        {dated ? (
          <Picker
            choices={TIME_BUCKETS.map((bucket) => ({
              label: BUCKET_LABELS[bucket],
              value: bucket,
            }))}
            label="By"
            onPick={(bucket) => {
              change({ bucket });
            }}
            value={options.bucket}
          />
        ) : null}
        <Picker
          choices={AGGREGATE_FUNCTIONS.filter((fn) => fn === "count" || measurable.length > 0).map(
            (fn) => ({ label: AGGREGATE_FUNCTION_LABELS[fn], value: fn }),
          )}
          label="Measure"
          onPick={(measureFn) => {
            change({
              measure:
                measureFn === "count" || measurable.some((field) => field.id === options.measure)
                  ? options.measure
                  : measurable[0]?.id,
              measureFn,
            });
          }}
          value={measure.fn}
        />
        {measure.fn === "count" ? null : (
          <Picker
            choices={fieldChoices(measurable)}
            label="Of"
            onPick={(measureId) => {
              change({ measure: measureId });
            }}
            value={measure.field}
          />
        )}
      </Header>
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
        <AggregateChart
          className="aspect-auto h-[min(28rem,60vh)] w-full"
          empty={`No ${object.labelPlural.toLowerCase()} match`}
          input={{
            filter: query.filter,
            groupBy: [{ field: groupBy.id, bucket: dated ? options.bucket : undefined }],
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

export const ChartView = (props: ChartViewProps) => {
  const { fields, onOptionsChange, options, Original } = props;

  const groupBy =
    options === null
      ? undefined
      : fields.find((field) => field.id === options.groupBy && isGroupable(field));

  if (options === null || groupBy === undefined) {
    return (
      <Original
        notice={
          <MissingGroupBy
            fields={fields}
            onPick={(groupById) => {
              onOptionsChange({ ...options, groupBy: groupById });
            }}
          />
        }
      />
    );
  }

  return <Chart {...props} groupBy={groupBy} options={options} />;
};
