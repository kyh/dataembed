/**
 * An aggregate's groups as a chart draws them: a row per value of its first grouping (the axis,
 * or the slices), and a series per measure, or per value of a second grouping (its first measure
 * split by it, as stacked bars). Labels come from the groupings' fields: option labels, the
 * referenced records' labels, a bucket's period. Client-safe and pure.
 */
import { z } from "zod";

import { findRef } from "../crm/attribute-ref";
import type { Attribute } from "../crm/attribute-schema";
import type { JsonValue } from "../crm/value-schema";
import { isText } from "../crm/value-schema";
import type {
  AggregateGrouping,
  AggregateKey,
  AggregateMeasure,
  AggregateResult,
  AggregateValue,
  TimeBucket,
} from "./aggregate-schema";
import type { ReferenceLabels } from "./record-schema";

export const CHART_KINDS = ["bar", "line", "area", "pie"] as const;
export const chartKindSchema = z.enum(CHART_KINDS);
export type ChartKind = z.infer<typeof chartKindSchema>;

export interface SeriesEntry {
  key: string;
  label: string;
}

export interface SeriesRow extends SeriesEntry {
  /** One per series, in its order; null where the group has none. */
  values: (number | null)[];
}

export interface AggregateSeries {
  rows: SeriesRow[];
  series: SeriesEntry[];
  truncated: boolean;
}

/** A value of a field as text: the host's formatting (`useHost().fields.format`). */
export type FormatValue = (attribute: Attribute, value: JsonValue) => string;

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});

/**
 * A bucket's period, from its first day (`YYYY-MM-DD`): "Mar 2024", "Q1 2024". Read in UTC, since
 * the day is a calendar date the source already bucketed in the query's zone; another zone would
 * move it to the day before.
 */
export const bucketLabel = (day: string, bucket: TimeBucket): string => {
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

const MEASURE_NAMES = { avg: "Average", max: "Max", min: "Min", sum: "Sum" } as const;

/** What a measure is called: "Count", "Sum of Amount". */
export const measureLabel = (
  measure: AggregateMeasure,
  attributes: readonly Attribute[],
): string =>
  measure.fn === "count"
    ? "Count"
    : `${MEASURE_NAMES[measure.fn]} of ${findRef(attributes, measure.attributeId)?.label ?? measure.attributeId}`;

/** What an aggregate shows, as a chart's name: "Count by Stage", "Sum of Amount by Closed". */
export const aggregateTitle = (
  {
    groupBy,
    measures,
  }: { groupBy: readonly AggregateGrouping[]; measures: readonly AggregateMeasure[] },
  attributes: readonly Attribute[],
): string => {
  const measured = measures.map((measure) => measureLabel(measure, attributes)).join(", ");
  const groups = groupBy.map(
    ({ attributeId }) => findRef(attributes, attributeId)?.label ?? attributeId,
  );
  return groups.length === 0 ? measured : `${measured} by ${groups.join(" and ")}`;
};

interface Grouping {
  attribute: Attribute | null;
  bucket: TimeBucket | undefined;
}

const keyLabel = (
  { attribute, bucket }: Grouping,
  key: AggregateKey,
  labels: ReferenceLabels,
  format: FormatValue,
): string => {
  if (key === null) {
    return attribute ? `No ${attribute.label}` : "No value";
  }
  if (bucket !== undefined && isText(key)) {
    return bucketLabel(key, bucket);
  }
  const text = String(key);
  if (attribute === null) {
    return text;
  }
  if (attribute.type === "record_reference") {
    const target = attribute.config.reference?.targetObjectId;
    return (target === undefined ? undefined : labels[target]?.[text]) ?? text;
  }
  return format(attribute, key) || text;
};

/** A measure's value as a chart plots it: a big sum's text as its number, a date's as none. */
const plotted = (value: AggregateValue | undefined): number | null => {
  if (value === undefined || value === null) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const keyOf = (key: AggregateKey) => JSON.stringify(key);

interface SeriesInput {
  attributes: readonly Attribute[];
  format: FormatValue;
  groupBy: readonly AggregateGrouping[];
  measures: readonly AggregateMeasure[];
}

/** The groups `records.aggregate` answered for `groupBy` and `measures`, as rows and series. */
export const aggregateSeries = (
  result: AggregateResult,
  { attributes, format, groupBy, measures }: SeriesInput,
): AggregateSeries => {
  const [axis, split] = groupBy.map((grouping): Grouping => ({
    attribute: findRef(attributes, grouping.attributeId),
    bucket: grouping.bucket,
  }));
  const labelOf = (grouping: Grouping, key: AggregateKey) =>
    keyLabel(grouping, key, result.referenceLabels, format);
  const rowLabel = (key: AggregateKey) => (axis === undefined ? "All" : labelOf(axis, key));
  if (split === undefined) {
    return {
      rows: result.groups.map((group) => {
        const key = group.keys[0] ?? null;
        return {
          key: keyOf(key),
          label: rowLabel(key),
          values: measures.map((_, at) => plotted(group.values[at])),
        };
      }),
      series: measures.map((measure, at) => ({
        key: String(at),
        label: measureLabel(measure, attributes),
      })),
      truncated: result.truncated,
    };
  }
  const series = new Map<string, SeriesEntry>();
  const rows = new Map<string, { label: string; values: Map<string, number | null> }>();
  for (const group of result.groups) {
    const [first = null, second = null] = group.keys;
    const seriesKey = keyOf(second);
    if (!series.has(seriesKey)) {
      series.set(seriesKey, { key: seriesKey, label: labelOf(split, second) });
    }
    const rowKey = keyOf(first);
    const row = rows.get(rowKey) ?? { label: rowLabel(first), values: new Map() };
    row.values.set(seriesKey, plotted(group.values[0]));
    rows.set(rowKey, row);
  }
  const entries = [...series.values()];
  return {
    rows: [...rows].map(([key, row]) => ({
      key,
      label: row.label,
      values: entries.map((entry) => row.values.get(entry.key) ?? null),
    })),
    series: entries,
    truncated: result.truncated,
  };
};
