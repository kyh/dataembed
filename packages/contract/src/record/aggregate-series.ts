import { z } from "zod";

import { findRef } from "../field/field-ref.ts";
import type { Field, SelectOptionColor } from "../field/field-schema.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { isText } from "../value/value-schema.ts";
import type {
  AggregateGrouping,
  AggregateKey,
  AggregateMeasure,
  AggregateResult,
  AggregateSort,
  AggregateValue,
  TimeBucket,
} from "./aggregate-schema.ts";
import { AGGREGATE_FUNCTION_LABELS } from "./aggregate-schema.ts";
import type { ReferenceLabels } from "./record-schema.ts";
import { referenceLabelOf } from "./record-schema.ts";

export const CHART_KINDS = ["bar", "line", "area", "pie"] as const;
export const chartKindSchema = z.enum(CHART_KINDS);

export type ChartKind = z.infer<typeof chartKindSchema>;

interface SeriesEntry {
  color: SelectOptionColor | null;
  key: string;
  label: string;
}

interface SeriesRow extends SeriesEntry {
  values: (number | null)[];
}

export type FormatValue = (field: Field, value: JsonValue) => string;

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

/**
 * Read in UTC: the day is a calendar date the source already bucketed in the query's zone, and
 * another zone would move it to the day before.
 */
export const bucketLabel = (day: string, bucket: TimeBucket) => {
  const date = new Date(`${day}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    return day;
  }

  switch (bucket) {
    case "day": {
      return DAY_FORMAT.format(date);
    }

    case "week": {
      return `Week of ${DAY_FORMAT.format(date)}`;
    }

    case "month": {
      return MONTH_FORMAT.format(date);
    }

    case "quarter": {
      return `Q${Math.floor(date.getUTCMonth() / 3) + 1} ${date.getUTCFullYear()}`;
    }

    case "year": {
      return String(date.getUTCFullYear());
    }

    default: {
      return bucket satisfies never;
    }
  }
};

export const measureLabel = (measure: AggregateMeasure, fields: readonly Field[]) =>
  measure.fn === "count"
    ? AGGREGATE_FUNCTION_LABELS.count
    : `${AGGREGATE_FUNCTION_LABELS[measure.fn]} of ${findRef(fields, measure.field)?.label ?? measure.field}`;

export const aggregateTitle = (
  {
    groupBy,
    measures,
  }: { groupBy: readonly AggregateGrouping[]; measures: readonly AggregateMeasure[] },
  fields: readonly Field[],
) => {
  const measured = measures.map((measure) => measureLabel(measure, fields)).join(", ");

  const groups = groupBy.map(({ field: fieldId }) => findRef(fields, fieldId)?.label ?? fieldId);

  return groups.length === 0 ? measured : `${measured} by ${groups.join(" and ")}`;
};

interface Grouping {
  field: Field | null;
  bucket: TimeBucket | undefined;
}

export const keyLabel = (
  { field, bucket }: Grouping,
  key: AggregateKey,
  labels: ReferenceLabels,
  format: FormatValue,
) => {
  if (key === null) {
    return field ? `No ${field.label}` : "No value";
  }

  if (bucket !== undefined && isText(key)) {
    return bucketLabel(key, bucket);
  }

  const text = String(key);

  if (field === null) {
    return text;
  }

  if (field.type === "record_reference") {
    const target = field.config.reference?.targetObjectId;

    return target === undefined ? text : referenceLabelOf(labels, target, text);
  }

  return format(field, key) || text;
};

const keyColor = ({ field, bucket }: Grouping, key: AggregateKey) =>
  bucket === undefined && isText(key)
    ? (field?.config.options?.find((option) => option.value === key)?.color ?? null)
    : null;

export const plotted = (value: AggregateValue | undefined) => {
  if (value === undefined || value === null) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
};

const keyOf = (key: AggregateKey) => JSON.stringify(key);

const inOptionOrder = (rows: SeriesRow[], axis: Grouping | undefined, sort: AggregateSort) => {
  const options = axis?.bucket === undefined ? axis?.field?.config.options : undefined;

  if (!options || sort.by !== "group") {
    return rows;
  }

  const last = options.length - 1;

  const ranks = new Map(
    options.map((option, index) => [
      keyOf(option.value),
      sort.direction === "desc" ? last - index : index,
    ]),
  );

  const rankOf = ({ key }: SeriesRow) =>
    key === keyOf(null) ? options.length + 1 : (ranks.get(key) ?? options.length);

  return rows.toSorted((a, b) => rankOf(a) - rankOf(b));
};

interface SeriesInput {
  fields: readonly Field[];
  format: FormatValue;
  groupBy: readonly AggregateGrouping[];
  measures: readonly AggregateMeasure[];
  sort: AggregateSort;
}

/**
 * What a chart draws from an aggregate: a row per group of the first grouping and a series per
 * measure, or per group of a second grouping. A row or series that is a select's option carries
 * the option's color, the one its chip shows in the grid.
 */
export const aggregateSeries = (
  result: AggregateResult,
  { fields, format, groupBy, measures, sort }: SeriesInput,
) => {
  const [axis, split] = groupBy.map((grouping) => ({
    field: findRef(fields, grouping.field),
    bucket: grouping.bucket,
  }));

  const labelOf = (grouping: Grouping, key: AggregateKey) =>
    keyLabel(grouping, key, result.referenceLabels, format);

  const rowLabel = (key: AggregateKey) => (axis === undefined ? "All" : labelOf(axis, key));

  if (split === undefined) {
    const rows = result.groups.map((group) => {
      const key = group.keys[0] ?? null;

      return {
        color: axis === undefined ? null : keyColor(axis, key),
        key: keyOf(key),
        label: rowLabel(key),
        values: measures.map((_, at) => plotted(group.values[at])),
      };
    });

    return {
      rows: inOptionOrder(rows, axis, sort),
      series: measures.map((measure, at) => ({
        color: null,
        key: String(at),
        label: measureLabel(measure, fields),
      })),
      truncated: result.truncated,
    };
  }

  const series = new Map<string, SeriesEntry>();

  const rows = new Map<
    string,
    { color: SelectOptionColor | null; label: string; values: Map<string, number | null> }
  >();

  for (const group of result.groups) {
    const [first = null, second = null] = group.keys;
    const seriesKey = keyOf(second);

    if (!series.has(seriesKey)) {
      series.set(seriesKey, {
        color: keyColor(split, second),
        key: seriesKey,
        label: labelOf(split, second),
      });
    }

    const rowKey = keyOf(first);

    const row = rows.get(rowKey) ?? {
      color: axis === undefined ? null : keyColor(axis, first),
      label: rowLabel(first),
      values: new Map(),
    };

    row.values.set(seriesKey, plotted(group.values[0]));
    rows.set(rowKey, row);
  }

  const entries = [...series.values()];

  return {
    rows: inOptionOrder(
      [...rows].map(([key, row]) => ({
        color: row.color,
        key,
        label: row.label,
        values: entries.map((entry) => row.values.get(entry.key) ?? null),
      })),
      axis,
      sort,
    ),
    series: entries,
    truncated: result.truncated,
  };
};
