// One statement, filter and search compiled as a list's are. A date groups by its calendar unit in
// the query's zone (`timestamp` without zone is UTC wall time, as filters read it). An average is a
// float8; a sum keeps its type, and its text when a number would round it.
import type { AggregateKey, AggregateValue } from "@repo/contract/record/aggregate-schema";
import {
  aggregateKeySchema,
  aggregateValueSchema,
  MAX_AGGREGATE_GROUPINGS,
  MAX_AGGREGATE_GROUPS,
  MAX_AGGREGATE_MEASURES,
  TIME_BUCKETS,
} from "@repo/contract/record/aggregate-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { queryError, validationError } from "./errors";
import type { AggregateGroup, AggregateMeasure, AggregateQuery, AggregateResult } from "./source";
import type { PgColumn } from "./binding";
import { columnOf, comparableOf, tableOf } from "./binding";
import type { TextRow } from "./compile";
import { whereClause } from "./compile";
import {
  assertTimeZone,
  compileFilter,
  compileSearch,
  createFilterContext,
} from "./compile-filter";
import { numberFromText, valueFromText } from "./normalize";
import type { SqlQuery } from "./sql";
import { createParamList, quoteIdent } from "./sql";

interface Selected<T> {
  alias: string;
  read: (text: string) => T;
}

export interface CompiledAggregate extends SqlQuery {
  groups: Selected<AggregateKey>[];
  /** Groups asked for (the statement fetches one more, to tell when there are more). */
  limit: number;
  measures: Selected<AggregateValue>[];
}

interface Planned<T> {
  expression: string;
  read: (text: string) => T;
}

const keyOf = (value: JsonValue): AggregateKey => {
  const key = aggregateKeySchema.safeParse(value);
  if (!key.success) {
    throw queryError("The database returned a group of an unexpected type.");
  }
  return key.data;
};

const measureOf = (value: JsonValue): AggregateValue => {
  const measured = aggregateValueSchema.safeParse(value);
  if (!measured.success) {
    throw queryError("The database returned a measure of an unexpected type.");
  }
  return measured.data;
};

const isTimeBucket = (unit: string) => TIME_BUCKETS.some((bucket) => bucket === unit);

const scalarColumn = (query: AggregateQuery, name: string, use: string): PgColumn => {
  const column = columnOf(query.object, name);
  if (column.isArray) {
    throw validationError(`"${name}" holds a list, so it can't be ${use}.`, name);
  }
  return column;
};

const bucketExpression = (column: PgColumn, unit: string, timeZone: () => string) => {
  if (!isTimeBucket(unit)) {
    throw validationError(`Unknown time unit "${unit}".`, column.column);
  }
  const identifier = quoteIdent(column.column);
  if (column.kind === "date") {
    return `date_trunc('${unit}', ${identifier}::timestamp)::date`;
  }
  if (column.kind !== "timestamp") {
    throw validationError(
      `"${column.column}" isn't a date, so it can't be grouped by ${unit}.`,
      column.column,
    );
  }
  const local =
    column.cast === "timestamptz"
      ? `${identifier} AT TIME ZONE ${timeZone()}`
      : `(${identifier} AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone()}`;
  return `date_trunc('${unit}', ${local})::date`;
};

const groupOf = (
  query: AggregateQuery,
  group: AggregateGroup,
  timeZone: () => string,
): Planned<AggregateKey> => {
  const column = scalarColumn(query, group.column, "grouped by");
  if (group.bucket !== null) {
    return { expression: bucketExpression(column, group.bucket, timeZone), read: (text) => text };
  }
  if (column.kind === "json") {
    throw validationError(
      `"${column.column}" holds JSON, so it can't be grouped by.`,
      column.column,
    );
  }
  return {
    expression: comparableOf(column).expression,
    read: (text) => keyOf(valueFromText(column, text)),
  };
};

const MEASURED_KINDS = {
  avg: ["number"],
  max: ["number", "date", "timestamp"],
  min: ["number", "date", "timestamp"],
  sum: ["number"],
} as const;

const measurePlan = (query: AggregateQuery, measure: AggregateMeasure): Planned<AggregateValue> => {
  if (measure.fn === "count") {
    return { expression: "count(*)", read: (text) => measureOf(numberFromText(text, "int8")) };
  }
  const { fn } = measure;
  const column = scalarColumn(query, measure.column, "measured");
  const kinds: readonly string[] = MEASURED_KINDS[fn];
  if (!kinds.includes(column.kind)) {
    throw validationError(
      `${fn} takes ${fn === "sum" || fn === "avg" ? "a number" : "a number or a date"}; "${column.column}" isn't one.`,
      column.column,
    );
  }
  const identifier = quoteIdent(column.column);
  if (fn === "avg") {
    return {
      expression: `avg(${identifier})::float8`,
      read: (text) => measureOf(numberFromText(text, "float8")),
    };
  }
  return {
    expression: `${fn}(${identifier})`,
    read: (text) => measureOf(valueFromText(column, text)),
  };
};

const assertBetween = (count: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(count) || count < min || count > max) {
    throw validationError(`${what} must be between ${min} and ${max}.`);
  }
};

export const compileAggregate = (query: AggregateQuery): CompiledAggregate => {
  assertBetween(query.groupBy.length, 0, MAX_AGGREGATE_GROUPINGS, "Groupings");
  assertBetween(query.measures.length, 1, MAX_AGGREGATE_MEASURES, "Measures");
  assertBetween(query.limit, 1, MAX_AGGREGATE_GROUPS, "The number of groups");
  const params = createParamList();
  const context = createFilterContext(query.object, params, {
    now: query.now,
    timeZone: assertTimeZone(query.timeZone),
  });
  const groups = query.groupBy.map((group) => groupOf(query, group, context.timeZone));
  const measures = query.measures.map((measure) => measurePlan(query, measure));
  const where = whereClause([
    compileFilter(context, query.filter),
    compileSearch(context, query.search),
  ]);
  const selected = [
    ...groups.map(({ expression }, index) => `(${expression})::text AS ${quoteIdent(`g${index}`)}`),
    ...measures.map(
      ({ expression }, index) => `(${expression})::text AS ${quoteIdent(`m${index}`)}`,
    ),
  ];
  const groupKeys = groups.map(({ expression }) => expression);
  const direction = query.sort.direction === "desc" ? "DESC" : "ASC";
  const [first] = measures;
  const order = [
    ...(query.sort.by === "measure" && first
      ? [`${first.expression} ${direction} NULLS LAST`]
      : []),
    ...groupKeys.map((key) => `${key} ${query.sort.by === "group" ? direction : "ASC"} NULLS LAST`),
  ];
  const grouped =
    groupKeys.length === 0 ? "" : ` GROUP BY ${groupKeys.join(", ")} ORDER BY ${order.join(", ")}`;
  const limit = params.bind(String(query.limit + 1), "int8");
  return {
    groups: groups.map(({ read }, index) => ({ alias: `g${index}`, read })),
    limit: query.limit,
    measures: measures.map(({ read }, index) => ({ alias: `m${index}`, read })),
    params: params.values,
    text: `SELECT ${selected.join(", ")} FROM ${tableOf(query.object)}${where}${grouped} LIMIT ${limit}`,
  };
};

const readAlias = <T>(row: TextRow, { alias, read }: Selected<T>): T | null => {
  const text = row[alias];
  return text === undefined || text === null ? null : read(text);
};

export const readAggregate = (
  compiled: CompiledAggregate,
  rows: readonly TextRow[],
): AggregateResult => ({
  rows: rows.slice(0, compiled.limit).map((row) => ({
    keys: compiled.groups.map((group) => readAlias(row, group)),
    values: compiled.measures.map((measure) => readAlias(row, measure)),
  })),
  truncated: rows.length > compiled.limit,
});
