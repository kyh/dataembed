/**
 * `SourceFilter` / search → a parameterized SQL boolean expression.
 *
 * Semantics (documented once here; the grid, agents and MCP all rely on them):
 * - Text `eq`/`ne` are exact (case-sensitive, index-friendly); `iLike`/`notILike`/`startsWith`/
 *   `endsWith` are case-insensitive with `%`/`_` escaped.
 * - Negative operators (`ne`, `notInArray`, `notILike`) include NULL rows, matching the grid's
 *   client-side filtering.
 * - A condition with no value (empty string or empty list) is ignored, as the grid does.
 * - `inArray` on an array column means overlap (`&&`).
 * - `isEmpty`: NULL, `''` for text, an empty array, or `null`/`""`/`[]`/`{}` for json.
 * - Dates: `YYYY-MM-DD` values are calendar days in the query's time zone, compared with
 *   half-open ranges built in SQL. Timestamp columns also accept full ISO date-times (instants).
 *   `timestamp` without zone is treated as UTC wall time.
 * - `isRelativeToToday` takes `"<±n> day(s)|week(s)|month(s)"` and matches the one-unit window
 *   starting n units from today (calendar months, not 30 days).
 * - Booleans take `"true"`/`"false"`, and NULL counts as false (an empty checkbox is unchecked):
 *   `eq true` / `ne false` is `IS TRUE`; `eq false` / `ne true` is `IS NOT TRUE`.
 * - Number values are validated decimals; integer columns compare against `int8` when the value
 *   is integral (index-friendly), else `numeric`.
 * - Overlay pushdown (`kind: "records"`) compares the key columns natively against the decoded
 *   record ids, capped at `MAX_RECORD_IDS`.
 */
import type { FilterOperator } from "@repo/contract/crm/filter-schema";
import { parseRelativeDate } from "@repo/contract/crm/filter-schema";
import { isCalendarDate } from "@repo/contract/crm/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/crm/value-text";
import { isKnownTimeZone } from "@repo/contract/record/record-schema";

import { validationError } from "../errors";
import { decodeRecordId } from "../record-id";
import type {
  ColumnKind,
  ListQuery,
  ObjectBinding,
  SourceCondition,
  SourceFilter,
} from "../source";
import type { Comparable, PgColumn } from "./binding";
import { columnOf, keyColumnsOf, keyComparableOf } from "./binding";
import { isUuidText } from "./normalize";
import type { ParamList } from "./sql";
import { escapeLike, LIKE_ESCAPE, quoteIdent } from "./sql";

/** Most record ids a `records` condition (overlay pushdown) or a by-id call may carry. */
export const MAX_RECORD_IDS = 5000;
/** Most values in one `inArray`/`notInArray` list. */
const MAX_LIST_VALUES = 1000;
/** Longest search text. */
const MAX_SEARCH_LENGTH = 1000;

const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/u;
const INT8_TEXT = /^[+-]?\d{1,19}$/u;
const INT8_MIN = -(2n ** 63n);
const INT8_MAX = 2n ** 63n - 1n;
const INTEGER_CASTS: ReadonlySet<string> = new Set(["int2", "int4", "int8"]);

type ColumnCondition = Extract<SourceCondition, { kind: "column" }>;
type RecordsCondition = Extract<SourceCondition, { kind: "records" }>;
type ConditionValue = ColumnCondition["value"];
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
  /** The query's time zone, bound once on first use. */
  timeZone: () => string;
  /** The query's day (its `now` in its time zone) as a `date` expression, bound once. */
  today: () => string;
}

/**
 * A filter context whose parameters are bound lazily, once: the time zone, and the query's
 * moment, which relative dates count from (never the server's clock: one call's list, count and
 * overlay conditions agree on "today", however long it runs).
 */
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

/** Validates an IANA time zone name; unknown zones are rejected before Postgres sees them. */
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

/** The single value of a scalar operator; `null` when empty (the condition is ignored). */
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

/** The values of a list operator, empty ones dropped; a plain string is a one-item list. */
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

/** `[from, to]` of `isBetween`; either side may be empty (open-ended). */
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

// ─── emptiness ──────────────────────────────────────────────────────────────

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

// ─── text-like columns (text, uuid, enum, other, json) ──────────────────────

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

const likeCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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

/** Text comparison target: native for text/uuid, by text for enum/other (labels may be stale). */
const textComparable = (column: PgColumn) => {
  const identifier = quoteIdent(column.column);
  if (column.kind === "uuid") {
    return { cast: "uuid", expression: identifier };
  }
  return { cast: "text", expression: column.kind === "text" ? identifier : `${identifier}::text` };
};

const textCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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

// ─── numbers ────────────────────────────────────────────────────────────────

const isInt8Text = (text: string) => {
  if (!INT8_TEXT.test(text)) {
    return false;
  }
  const value = BigInt(text);
  return value >= INT8_MIN && value <= INT8_MAX;
};

/** The cast number values bind as: int8 for integral values on integer columns, else numeric. */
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

const numberCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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

// ─── booleans ───────────────────────────────────────────────────────────────

const booleanCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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

// ─── dates and timestamps ───────────────────────────────────────────────────

/** A date filter value: a calendar day, or (timestamp columns only) an exact ISO instant. */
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

/**
 * SQL for the start of the calendar day `dayExpression` in the column's own terms: the day
 * itself for `date`; local midnight in the query's zone as an instant for `timestamptz`; and
 * that instant as UTC wall time for `timestamp` (stored values are treated as UTC).
 */
const dayStart = (context: FilterContext, column: PgColumn, dayExpression: string) => {
  if (column.kind === "date") {
    return dayExpression;
  }
  const instant = `((${dayExpression})::timestamp AT TIME ZONE ${context.timeZone()})`;
  return column.cast === "timestamptz" ? instant : `(${instant} AT TIME ZONE 'UTC')`;
};

/** Half-open bounds of one calendar day: `[start, end)`. */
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

const dateCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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
    return text === null ? null : relativeCondition(context, column, text);
  }
  throw unsupported(operator, column);
};

// ─── arrays ─────────────────────────────────────────────────────────────────

interface TextCheck {
  check: (text: string) => boolean;
  expected: string;
}

const isBooleanText = (text: string) => text === "true" || text === "false";

/** Per-kind validation for texts that will be cast to a column's type. */
const TEXT_CHECKS: Partial<Record<ColumnKind, TextCheck>> = {
  boolean: { check: isBooleanText, expected: "true or false" },
  date: { check: isCalendarDate, expected: "a date (YYYY-MM-DD)" },
  number: { check: isNumericText, expected: "a number" },
  timestamp: { check: isIsoTimestamp, expected: "an ISO date-time" },
  uuid: { check: isUuidText, expected: "a UUID" },
};

const arrayCondition = (context: FilterContext, column: PgColumn, condition: ColumnCondition) => {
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

// ─── records (overlay pushdown, by-id calls) ────────────────────────────────

/** One key column's share of a list of record ids: how it compares, and each id's text for it. */
interface KeyPart {
  comparable: Comparable;
  /** The column's text of each id, in the order the ids were given. */
  texts: string[];
}

/**
 * Decodes record ids into one text list per key column, each text validated for its column's
 * kind (so casting it back can't fail), at most `MAX_RECORD_IDS` ids.
 */
export const keyPartsOf = (object: ObjectBinding, recordIds: readonly string[]): KeyPart[] => {
  const keyColumns = keyColumnsOf(object);
  if (!keyColumns) {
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

/**
 * `(key…) matches one of these record ids`. Ids are decoded into key texts (validated per
 * column kind) and compared natively, so the primary-key index applies.
 */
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

const recordsCondition = (context: FilterContext, condition: RecordsCondition) => {
  if (condition.recordIds.length === 0) {
    return condition.negate ? "TRUE" : "FALSE";
  }
  const membership = recordMembership(context.params, context.object, condition.recordIds);
  return condition.negate ? `NOT (${membership})` : membership;
};

// ─── entry points ───────────────────────────────────────────────────────────

const columnCondition = (context: FilterContext, condition: ColumnCondition) => {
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

/**
 * Compiles a filter group, its nested groups each parenthesized (`(a OR b) AND c`); null when it
 * constrains nothing (a group whose conditions all have no value is left out).
 */
export const compileFilter = (
  context: FilterContext,
  filter: SourceFilter | null,
): string | null => {
  if (!filter) {
    return null;
  }
  const parts = filter.conditions
    .map((entry) => {
      if ("conditions" in entry) {
        return compileFilter(context, entry);
      }
      return entry.kind === "records"
        ? recordsCondition(context, entry)
        : columnCondition(context, entry);
    })
    .filter((part) => part !== null);
  if (parts.length <= 1) {
    return parts[0] ?? null;
  }
  return `(${parts.join(filter.join === "or" ? " OR " : " AND ")})`;
};

/** Case-insensitive substring search OR-ed across columns (compared by their text). */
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
