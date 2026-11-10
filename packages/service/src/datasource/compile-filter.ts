// Semantics the grid, agents and MCP rely on: negative operators include NULL rows (as the grid
// filters); a condition `conditionStatus` (contract filter-schema) calls incomplete is ignored;
// `inArray` on an array column means overlap; dates are calendar days in the query's zone,
// `timestamp` read as UTC wall time; relative dates count whole calendar units; NULL booleans
// count as false (an empty checkbox is unchecked).
import type { FilterOperator } from "@repo/contract/crm/filter-schema";
import { parseRelativeDate } from "@repo/contract/crm/filter-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";
import { isKnownTimeZone } from "@repo/contract/record/record-schema";

import { validationError } from "./errors";
import { decodeRecordId } from "./record-id";
import type { ColumnKind, ListQuery, ObjectBinding, SourceCondition, SourceFilter } from "./source";
import type { Comparable, PgColumn } from "./binding";
import { columnOf, keyColumnsOf, keyComparableOf } from "./binding";
import { isUuidText } from "./normalize";
import type { ParamList } from "./sql";
import { escapeLike, LIKE_ESCAPE, quoteIdent } from "./sql";

export const MAX_RECORD_IDS = 5000;
const MAX_LIST_VALUES = 1000;
const MAX_SEARCH_LENGTH = 1000;

const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/u;
const INT8_TEXT = /^[+-]?\d{1,19}$/u;
const INT8_MIN = -(2n ** 63n);
const INT8_MAX = 2n ** 63n - 1n;
const INTEGER_CASTS: ReadonlySet<string> = new Set(["int2", "int4", "int8"]);

type ConditionValue = SourceCondition["value"];
type ComparisonOperator = "eq" | "gt" | "gte" | "lt" | "lte" | "ne";

const COMPARISON_SQL: Record<Exclude<ComparisonOperator, "ne">, string> = {
  eq: "=",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
};

const isComparison = (operator: FilterOperator): operator is ComparisonOperator =>
  operator === "eq" ||
  operator === "ne" ||
  operator === "lt" ||
  operator === "lte" ||
  operator === "gt" ||
  operator === "gte";

interface FilterContext {
  object: ObjectBinding;
  params: ParamList;
  timeZone: () => string;
  today: () => string;
}

// Relative dates count from the query's moment, never the server's clock, so one call's list and
// count agree on "today" however long it runs.
export const createFilterContext = (
  object: ObjectBinding,
  params: ParamList,
  query: { now: Date; timeZone: string },
): FilterContext => {
  let zone: string | null = null;
  let today: string | null = null;
  const timeZone = () => {
    zone ??= params.bind(query.timeZone, "text");
    return zone;
  };
  return {
    object,
    params,
    timeZone,
    today: () => {
      today ??= `(${params.bind(query.now.toISOString(), "timestamptz")} AT TIME ZONE ${timeZone()})::date`;
      return today;
    },
  };
};

export const assertTimeZone = (timeZone: string) => {
  if (!TIME_ZONE_PATTERN.test(timeZone) || !isKnownTimeZone(timeZone)) {
    throw validationError(`Unknown time zone "${timeZone}".`);
  }
  return timeZone;
};

const unsupported = (operator: FilterOperator, column: PgColumn) =>
  validationError(`The "${operator}" filter does not apply to "${column.column}".`, column.column);

const requireValid = (column: PgColumn, valid: boolean, expected: string) => {
  if (!valid) {
    throw validationError(`"${column.column}" expects ${expected}.`, column.column);
  }
};

const scalarValue = (value: ConditionValue, column: PgColumn) => {
  if (!Array.isArray(value)) {
    return value === "" ? null : value;
  }
  if (value.length > 1) {
    throw validationError(`Expected one value for "${column.column}".`, column.column);
  }
  const [first = ""] = value;
  return first === "" ? null : first;
};

const listValue = (value: ConditionValue, column: PgColumn) => {
  const values = (Array.isArray(value) ? value : [value]).filter((item) => item !== "");
  if (values.length > MAX_LIST_VALUES) {
    throw validationError(
      `Too many values for "${column.column}" (max ${MAX_LIST_VALUES}).`,
      column.column,
    );
  }
  return values;
};

const rangeValue = (value: ConditionValue, column: PgColumn) => {
  if (!Array.isArray(value) || value.length !== 2) {
    throw validationError(`"is between" on "${column.column}" needs two values.`, column.column);
  }
  const [from = "", to = ""] = value.map((item) => item.trim());
  return { from: from === "" ? null : from, to: to === "" ? null : to };
};

const joinAnd = (parts: readonly (string | null)[]) => {
  const present = parts.filter((part) => part !== null);
  if (present.length <= 1) {
    return present[0] ?? null;
  }
  return `(${present.join(" AND ")})`;
};

const isEmptyExpression = (column: PgColumn) => {
  const identifier = quoteIdent(column.column);
  if (column.isArray) {
    return `(${identifier} IS NULL OR cardinality(${identifier}) = 0)`;
  }
  if (column.kind === "text" || column.kind === "other") {
    return `(${identifier} IS NULL OR ${identifier}::text = '')`;
  }
  if (column.kind === "json") {
    return `(${identifier} IS NULL OR ${identifier}::jsonb IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb))`;
  }
  return null;
};

const emptiness = (column: PgColumn, empty: boolean) => {
  const expression = isEmptyExpression(column);
  const identifier = quoteIdent(column.column);
  if (expression === null) {
    return empty ? `${identifier} IS NULL` : `${identifier} IS NOT NULL`;
  }
  // The expression is never NULL (a NULL column takes its IS NULL branch), so NOT is exact.
  return empty ? expression : `NOT ${expression}`;
};

const likePattern = (operator: FilterOperator, text: string) => {
  const escaped = escapeLike(text);
  if (operator === "startsWith") {
    return `${escaped}%`;
  }
  if (operator === "endsWith") {
    return `%${escaped}`;
  }
  return `%${escaped}%`;
};

const likeCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const text = scalarValue(condition.value, column);
  if (text === null) {
    return null;
  }
  const identifier = quoteIdent(column.column);
  const subject = column.kind === "text" ? identifier : `${identifier}::text`;
  const pattern = context.params.bind(likePattern(condition.operator, text), "text");
  const like = `ILIKE ${pattern} ESCAPE '${LIKE_ESCAPE}'`;
  return condition.operator === "notILike"
    ? `(${identifier} IS NULL OR ${subject} NOT ${like})`
    : `${subject} ${like}`;
};

/** By text for enum/other: labels may be stale. */
const textComparable = (column: PgColumn) => {
  const identifier = quoteIdent(column.column);
  if (column.kind === "uuid") {
    return { cast: "uuid", expression: identifier };
  }
  return { cast: "text", expression: column.kind === "text" ? identifier : `${identifier}::text` };
};

const textCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  if (
    operator === "iLike" ||
    operator === "notILike" ||
    operator === "startsWith" ||
    operator === "endsWith"
  ) {
    return likeCondition(context, column, condition);
  }
  if (column.kind === "json") {
    throw unsupported(operator, column);
  }
  const { cast, expression } = textComparable(column);
  const checkUuids = (texts: readonly string[]) =>
    requireValid(column, cast !== "uuid" || texts.every(isUuidText), "a UUID");
  if (operator === "eq" || operator === "ne") {
    const text = scalarValue(condition.value, column);
    if (text === null) {
      return null;
    }
    checkUuids([text]);
    const value = context.params.bind(text, cast);
    return operator === "eq"
      ? `${expression} = ${value}`
      : `${expression} IS DISTINCT FROM ${value}`;
  }
  if (operator === "inArray" || operator === "notInArray") {
    const values = listValue(condition.value, column);
    if (values.length === 0) {
      return null;
    }
    checkUuids(values);
    const match = `${expression} = ANY(${context.params.bindList(values, cast)})`;
    return operator === "inArray"
      ? match
      : `(${quoteIdent(column.column)} IS NULL OR NOT (${match}))`;
  }
  throw unsupported(operator, column);
};

const isInt8Text = (text: string) => {
  if (!INT8_TEXT.test(text)) {
    return false;
  }
  const value = BigInt(text);
  return value >= INT8_MIN && value <= INT8_MAX;
};

const numberCast = (column: PgColumn, values: readonly string[]) => {
  if (column.cast === "float4" || column.cast === "float8") {
    return "float8";
  }
  return INTEGER_CASTS.has(column.cast) && values.every(isInt8Text) ? "int8" : "numeric";
};

const checkedNumber = (column: PgColumn, text: string) => {
  const trimmed = text.trim();
  requireValid(column, isNumericText(trimmed), "a number");
  return trimmed;
};

const numberCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  const identifier = quoteIdent(column.column);
  const bindNumber = (text: string) => context.params.bind(text, numberCast(column, [text]));
  if (isComparison(operator)) {
    const text = scalarValue(condition.value, column);
    if (text === null) {
      return null;
    }
    const value = bindNumber(checkedNumber(column, text));
    return operator === "ne"
      ? `${identifier} IS DISTINCT FROM ${value}`
      : `${identifier} ${COMPARISON_SQL[operator]} ${value}`;
  }
  if (operator === "isBetween") {
    const { from, to } = rangeValue(condition.value, column);
    return joinAnd([
      from === null ? null : `${identifier} >= ${bindNumber(checkedNumber(column, from))}`,
      to === null ? null : `${identifier} <= ${bindNumber(checkedNumber(column, to))}`,
    ]);
  }
  if (operator === "inArray" || operator === "notInArray") {
    const values = listValue(condition.value, column).map((text) => checkedNumber(column, text));
    if (values.length === 0) {
      return null;
    }
    const list = context.params.bindList(values, numberCast(column, values));
    const match = `${identifier} = ANY(${list})`;
    return operator === "inArray" ? match : `(${identifier} IS NULL OR NOT (${match}))`;
  }
  throw unsupported(operator, column);
};

const booleanCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  if (operator !== "eq" && operator !== "ne") {
    throw unsupported(operator, column);
  }
  const text = scalarValue(condition.value, column);
  if (text === null) {
    return null;
  }
  requireValid(column, text === "true" || text === "false", '"true" or "false"');
  // An empty checkbox reads as unchecked: "is false" (and "is not true") include NULL.
  const checked = (operator === "eq") === (text === "true");
  return `${quoteIdent(column.column)} ${checked ? "IS TRUE" : "IS NOT TRUE"}`;
};

type DateValue = { day: string; kind: "day" } | { instant: string; kind: "instant" };

const parseDateValue = (column: PgColumn, text: string): DateValue => {
  if (isCalendarDate(text)) {
    return { day: text, kind: "day" };
  }
  if (column.kind === "timestamp" && isIsoTimestamp(text)) {
    return { instant: text, kind: "instant" };
  }
  throw validationError(
    `"${column.column}" expects ${column.kind === "date" ? "a date (YYYY-MM-DD)" : "a date (YYYY-MM-DD) or ISO date-time"}.`,
    column.column,
  );
};

/** `timestamp` values are taken as UTC wall time. */
const dayStart = (context: FilterContext, column: PgColumn, dayExpression: string) => {
  if (column.kind === "date") {
    return dayExpression;
  }
  const instant = `((${dayExpression})::timestamp AT TIME ZONE ${context.timeZone()})`;
  return column.cast === "timestamptz" ? instant : `(${instant} AT TIME ZONE 'UTC')`;
};

const dayBounds = (context: FilterContext, column: PgColumn, day: string) => {
  const dayParam = context.params.bind(day, "date");
  return {
    end: dayStart(context, column, `${dayParam} + 1`),
    start: dayStart(context, column, dayParam),
  };
};

const dayComparison = (
  context: FilterContext,
  column: PgColumn,
  operator: ComparisonOperator,
  day: string,
) => {
  const identifier = quoteIdent(column.column);
  const { end, start } = dayBounds(context, column, day);
  switch (operator) {
    case "eq": {
      return `(${identifier} >= ${start} AND ${identifier} < ${end})`;
    }
    case "ne": {
      return `(${identifier} IS NULL OR ${identifier} < ${start} OR ${identifier} >= ${end})`;
    }
    case "lt": {
      return `${identifier} < ${start}`;
    }
    case "lte": {
      return `${identifier} < ${end}`;
    }
    case "gt": {
      return `${identifier} >= ${end}`;
    }
    case "gte": {
      return `${identifier} >= ${start}`;
    }
    default: {
      const unknownOperator: never = operator;
      return unknownOperator;
    }
  }
};

const instantComparison = (
  context: FilterContext,
  column: PgColumn,
  operator: ComparisonOperator,
  instant: string,
) => {
  const identifier = quoteIdent(column.column);
  const value = context.params.bind(instant, column.cast);
  return operator === "ne"
    ? `${identifier} IS DISTINCT FROM ${value}`
    : `${identifier} ${COMPARISON_SQL[operator]} ${value}`;
};

const rangeStart = (context: FilterContext, column: PgColumn, value: DateValue) =>
  value.kind === "day"
    ? `${quoteIdent(column.column)} >= ${dayBounds(context, column, value.day).start}`
    : `${quoteIdent(column.column)} >= ${context.params.bind(value.instant, column.cast)}`;

const rangeEnd = (context: FilterContext, column: PgColumn, value: DateValue) =>
  value.kind === "day"
    ? `${quoteIdent(column.column)} < ${dayBounds(context, column, value.day).end}`
    : `${quoteIdent(column.column)} <= ${context.params.bind(value.instant, column.cast)}`;

const relativeCondition = (context: FilterContext, column: PgColumn, text: string) => {
  const relative = parseRelativeDate(text);
  if (!relative) {
    throw validationError(
      `"${column.column}" expects a relative date like "-7 days" or "2 weeks".`,
      column.column,
    );
  }
  // The unit is one of `RELATIVE_DATE_UNITS`' literals, so it is safe to splice as a named argument.
  const { unit } = relative;
  const amount = context.params.bind(String(relative.amount), "int4");
  const firstDay = `(${context.today()} + make_interval(${unit} => ${amount}))::date`;
  const nextDay = `(${firstDay} + make_interval(${unit} => 1))::date`;
  const identifier = quoteIdent(column.column);
  return `(${identifier} >= ${dayStart(context, column, firstDay)} AND ${identifier} < ${dayStart(context, column, nextDay)})`;
};

const dateCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  if (isComparison(operator)) {
    const text = scalarValue(condition.value, column);
    if (text === null) {
      return null;
    }
    const value = parseDateValue(column, text.trim());
    return value.kind === "day"
      ? dayComparison(context, column, operator, value.day)
      : instantComparison(context, column, operator, value.instant);
  }
  if (operator === "isBetween") {
    const { from, to } = rangeValue(condition.value, column);
    return joinAnd([
      from === null ? null : rangeStart(context, column, parseDateValue(column, from)),
      to === null ? null : rangeEnd(context, column, parseDateValue(column, to)),
    ]);
  }
  if (operator === "isRelativeToToday") {
    const text = scalarValue(condition.value, column);
    return text === null || text.trim() === "" ? null : relativeCondition(context, column, text);
  }
  throw unsupported(operator, column);
};

interface TextCheck {
  check: (text: string) => boolean;
  expected: string;
}

const isBooleanText = (text: string) => text === "true" || text === "false";

const TEXT_CHECKS: Partial<Record<ColumnKind, TextCheck>> = {
  boolean: { check: isBooleanText, expected: "true or false" },
  date: { check: isCalendarDate, expected: "a date (YYYY-MM-DD)" },
  number: { check: isNumericText, expected: "a number" },
  timestamp: { check: isIsoTimestamp, expected: "an ISO date-time" },
  uuid: { check: isUuidText, expected: "a UUID" },
};

const arrayCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  if (operator !== "inArray" && operator !== "notInArray") {
    throw unsupported(operator, column);
  }
  const values = listValue(condition.value, column);
  if (values.length === 0) {
    return null;
  }
  const rule = TEXT_CHECKS[column.kind];
  if (rule) {
    requireValid(column, values.every(rule.check), `values that are ${rule.expected}`);
  }
  const identifier = quoteIdent(column.column);
  // Enum labels may be stale and unknown types have no allowlisted cast: compare those by text.
  const byText = column.kind === "enum" || column.kind === "other" || column.kind === "json";
  const overlap = byText
    ? `${identifier}::text[] && ${context.params.bindList(values, "text")}`
    : `${identifier} && ${context.params.bindList(values, column.cast)}`;
  return operator === "inArray" ? overlap : `(${identifier} IS NULL OR NOT (${overlap}))`;
};

interface KeyPart {
  comparable: Comparable;
  texts: string[];
}

/**
 * Each text validated for its column's kind, so casting it back can't fail. The record service
 * refuses a keyless object first, in its own words (`requireKey`).
 */
export const keyPartsOf = (object: ObjectBinding, recordIds: readonly string[]): KeyPart[] => {
  const keyColumns = keyColumnsOf(object);
  if (!keyColumns || keyColumns.length === 0) {
    throw validationError("This object has no key, so its records cannot be addressed by id.");
  }
  if (recordIds.length > MAX_RECORD_IDS) {
    throw validationError(
      `Too many records to match (max ${MAX_RECORD_IDS.toLocaleString("en-US")}). Narrow the filter.`,
    );
  }
  const tuples = recordIds.map((id) => decodeRecordId(id, keyColumns.length));
  return keyColumns.map((column, index) => {
    const texts = tuples.map((tuple) => tuple[index] ?? "");
    const rule = column.isArray ? undefined : TEXT_CHECKS[column.kind];
    if (rule && !texts.every(rule.check)) {
      throw validationError(
        `Invalid record id: "${column.column}" expects ${rule.expected}.`,
        column.column,
      );
    }
    return { comparable: keyComparableOf(column), texts };
  });
};

/** Compared natively, so the primary-key index applies. */
export const recordMembership = (
  params: ParamList,
  object: ObjectBinding,
  recordIds: readonly string[],
) => {
  const lists = keyPartsOf(object, recordIds).map(({ comparable, texts }) => ({
    expression: comparable.expression,
    list: params.bindList(texts, comparable.cast),
  }));
  const [single] = lists;
  if (lists.length === 1 && single) {
    return `${single.expression} = ANY(${single.list})`;
  }
  const expressions = lists.map((entry) => entry.expression).join(", ");
  const unnest = lists.map((entry) => entry.list).join(", ");
  return `(${expressions}) IN (SELECT * FROM unnest(${unnest}))`;
};

const columnCondition = (context: FilterContext, condition: SourceCondition) => {
  const column = columnOf(context.object, condition.column);
  const { operator } = condition;
  if (operator === "isEmpty" || operator === "isNotEmpty") {
    return emptiness(column, operator === "isEmpty");
  }
  if (column.isArray) {
    return arrayCondition(context, column, condition);
  }
  switch (column.kind) {
    case "text":
    case "uuid":
    case "enum":
    case "other":
    case "json": {
      return textCondition(context, column, condition);
    }
    case "number": {
      return numberCondition(context, column, condition);
    }
    case "boolean": {
      return booleanCondition(context, column, condition);
    }
    case "date":
    case "timestamp": {
      return dateCondition(context, column, condition);
    }
    default: {
      const unknownKind: never = column.kind;
      return unknownKind;
    }
  }
};

export const compileFilter = (
  context: FilterContext,
  filter: SourceFilter | null,
): string | null => {
  if (!filter) {
    return null;
  }
  const parts = filter.conditions
    .map((entry) =>
      "conditions" in entry ? compileFilter(context, entry) : columnCondition(context, entry),
    )
    .filter((part) => part !== null);
  if (parts.length <= 1) {
    return parts[0] ?? null;
  }
  return `(${parts.join(filter.join === "or" ? " OR " : " AND ")})`;
};

export const compileSearch = (context: FilterContext, search: ListQuery["search"]) => {
  const text = search?.text.trim() ?? "";
  if (!search || text === "" || search.columns.length === 0) {
    return null;
  }
  if (text.length > MAX_SEARCH_LENGTH) {
    throw validationError(`Search text is too long (max ${MAX_SEARCH_LENGTH} characters).`);
  }
  const pattern = context.params.bind(`%${escapeLike(text)}%`, "text");
  const matches = search.columns.map((name) => {
    const column = columnOf(context.object, name);
    return `${quoteIdent(column.column)}::text ILIKE ${pattern} ESCAPE '${LIKE_ESCAPE}'`;
  });
  return matches.length === 1 ? (matches[0] ?? null) : `(${matches.join(" OR ")})`;
};
