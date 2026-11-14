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
  AggregateSort,
  AggregateValue,
  TimeBucket,
} from "./aggregate-schema";
import { AGGREGATE_FUNCTION_LABELS } from "./aggregate-schema";
import type { ReferenceLabels } from "./record-schema";
import { referenceLabelOf } from "./record-schema";

export const CHART_KINDS = ["bar", "line", "area", "pie"] as const;
export const chartKindSchema = z.enum(CHART_KINDS);
export type ChartKind = z.infer<typeof chartKindSchema>;

export interface SeriesEntry {
  key: string;
  label: string;
}

export interface SeriesRow extends SeriesEntry {
  values: (number | null)[];
}

export interface AggregateSeries {
  rows: SeriesRow[];
  series: SeriesEntry[];
  truncated: boolean;
}

export type FormatValue = (attribute: Attribute, value: JsonValue) => string;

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

export const measureLabel = (
  measure: AggregateMeasure,
  attributes: readonly Attribute[],
): string =>
  measure.fn === "count"
    ? AGGREGATE_FUNCTION_LABELS.count
    : `${AGGREGATE_FUNCTION_LABELS[measure.fn]} of ${findRef(attributes, measure.attributeId)?.label ?? measure.attributeId}`;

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
    return target === undefined ? text : referenceLabelOf(labels, target, text);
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

/**
 * A select's groups in its options' order, as a board's columns, since the source sorts them by
 * stored value; values it doesn't list come after, and no value last.
 */
const inOptionOrder = (rows: SeriesRow[], axis: Grouping | undefined, sort: AggregateSort) => {
  const options = axis?.bucket === undefined ? axis?.attribute?.config.options : undefined;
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
  attributes: readonly Attribute[];
  format: FormatValue;
  groupBy: readonly AggregateGrouping[];
  measures: readonly AggregateMeasure[];
  sort: AggregateSort;
}

export const aggregateSeries = (
  result: AggregateResult,
  { attributes, format, groupBy, measures, sort }: SeriesInput,
): AggregateSeries => {
  const [axis, split] = groupBy.map((grouping): Grouping => ({
    attribute: findRef(attributes, grouping.attributeId),
    bucket: grouping.bucket,
  }));
  const labelOf = (grouping: Grouping, key: AggregateKey) =>
    keyLabel(grouping, key, result.referenceLabels, format);
  const rowLabel = (key: AggregateKey) => (axis === undefined ? "All" : labelOf(axis, key));
  if (split === undefined) {
    const rows = result.groups.map((group) => {
      const key = group.keys[0] ?? null;
      return {
        key: keyOf(key),
        label: rowLabel(key),
        values: measures.map((_, at) => plotted(group.values[at])),
      };
    });
    return {
      rows: inOptionOrder(rows, axis, sort),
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
    rows: inOptionOrder(
      [...rows].map(([key, row]) => ({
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
