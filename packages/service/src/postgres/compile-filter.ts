import type { FilterOperator } from "@repo/contract/filter/filter-schema";
import { parseRelativeDate } from "@repo/contract/filter/filter-schema";
import { isKnownTimeZone } from "@repo/contract/record/record-schema";
import { isCalendarDate } from "@repo/contract/value/value-schema";
import { isIsoTimestamp, isNumericText } from "@repo/contract/value/value-text";

import type { PgColumn } from "./binding.ts";
import { columnOf, keyColumnsOf, keyComparableOf, tableOf } from "./binding.ts";
import { validationError } from "./errors.ts";
import { isUuidText, KIND_TEXT } from "./normalize.ts";
import { decodeRecordId } from "./record-id.ts";
import type {
  ListQuery,
  ObjectBinding,
  RelatedCondition,
  SourceCondition,
  SourceFilter,
  SqlCondition,
} from "./source.ts";
import type { ParamList } from "./sql.ts";
import { escapeLike, LIKE_ESCAPE, quoteIdent } from "./sql.ts";

export const MAX_RECORD_IDS = 5000;
const MAX_LIST_VALUES = 1000;
const MAX_SEARCH_LENGTH = 1000;

const INT8_TEXT = /^[+-]?\d{1,19}$/u;
const INT8_MIN = -(2n ** 63n);
const INT8_MAX = 2n ** 63n - 1n;
const INTEGER_CASTS: ReadonlySet<string> = new Set(["int2", "int4", "int8"]);

type ConditionValue = SourceCondition["value"];

type ComparisonOperator = "eq" | "gt" | "gte" | "lt" | "lte" | "ne";

const COMPARISON_SQL: Record<ComparisonOperator, string> = {
  eq: "=",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
  ne: "IS DISTINCT FROM",
};

const isComparison = (operator: FilterOperator): operator is ComparisonOperator =>
  Object.hasOwn(COMPARISON_SQL, operator);

interface FilterContext {
  object: ObjectBinding;
  params: ParamList;
  /** The alias the object's columns are named by, inside a subquery. */
  qualifier: string | null;
  timeZone: () => string;
  today: () => string;
}

const identOf = (context: FilterContext, column: PgColumn) =>
  context.qualifier === null
    ? quoteIdent(column.column)
    : `${context.qualifier}.${quoteIdent(column.column)}`;

const RELATED_ALIAS = quoteIdent("~related");

export const createFilterContext = (
  object: ObjectBinding,
  params: ParamList,
  query: { now: Date; timeZone: string },
) => {
  let zone: string | null = null;
  let today: string | null = null;

  const timeZone = () => {
    zone ??= params.bind(query.timeZone, "text");

    return zone;
  };

  return {
    object,
    params,
    qualifier: null,
    timeZone,
    today: () => {
      today ??= `(${params.bind(query.now.toISOString(), "timestamptz")} AT TIME ZONE ${timeZone()})::date`;

      return today;
    },
  };
};

export const assertTimeZone = (timeZone: string) => {
  if (!isKnownTimeZone(timeZone)) {
    throw validationError(`Unknown time zone "${timeZone}".`);
  }

  return timeZone;
};

const unsupported = (operator: FilterOperator, column: PgColumn) =>
  validationError(`The "${operator}" filter does not apply to "${column.column}".`, column.column);

const requireValid = (
  column: PgColumn,
  valid: boolean,
  expected = KIND_TEXT[column.kind].expected,
) => {
  if (!valid) {
    throw validationError(`"${column.column}" expects ${expected}.`, column.column);
  }
};

const missingValue = (column: PgColumn) =>
  validationError(`A filter on "${column.column}" needs a value.`, column.column);

const scalarValue = (value: ConditionValue, column: PgColumn) => {
  const values = Array.isArray(value) ? value : [value];

  if (values.length > 1) {
    throw validationError(`Expected one value for "${column.column}".`, column.column);
  }

  const [only = ""] = values;

  if (only === "") {
    throw missingValue(column);
  }

  return only;
};

const listValue = (value: ConditionValue, column: PgColumn) => {
  const values = (Array.isArray(value) ? value : [value]).filter((item) => item !== "");

  if (values.length === 0) {
    throw missingValue(column);
  }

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

  if (from === "" && to === "") {
    throw validationError(
      `"is between" on "${column.column}" needs a from or to value.`,
      column.column,
    );
  }

  return { from: from === "" ? null : from, to: to === "" ? null : to };
};

const joined = (parts: readonly (string | null)[], separator = " AND ") => {
  const present = parts.filter((part) => part !== null);

  if (present.length <= 1) {
    return present[0] ?? null;
  }

  return `(${present.join(separator)})`;
};

const isEmptyExpression = (context: FilterContext, column: PgColumn) => {
  const identifier = identOf(context, column);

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

const emptiness = (context: FilterContext, column: PgColumn, empty: boolean) => {
  const expression = isEmptyExpression(context, column);
  const identifier = identOf(context, column);

  if (expression === null) {
    return empty ? `${identifier} IS NULL` : `${identifier} IS NOT NULL`;
  }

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

const likeMatch = (
  context: FilterContext,
  column: PgColumn,
  condition: SourceCondition,
  subject: string,
) => {
  const text = scalarValue(condition.value, column);
  const pattern = context.params.bind(likePattern(condition.operator, text), "text");
  const like = `ILIKE ${pattern} ESCAPE '${LIKE_ESCAPE}'`;

  return condition.operator === "notILike"
    ? `(${subject} IS NULL OR ${subject} NOT ${like})`
    : `${subject} ${like}`;
};

const likeCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const identifier = identOf(context, column);

  return likeMatch(
    context,
    column,
    condition,
    column.kind === "text" ? identifier : `${identifier}::text`,
  );
};

const textComparable = (context: FilterContext, column: PgColumn) => {
  const identifier = identOf(context, column);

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

  const { cast, expression } = textComparable(context, column);

  const checkUuids = (texts: readonly string[]) => {
    requireValid(column, cast !== "uuid" || texts.every(isUuidText));
  };

  if (operator === "eq" || operator === "ne") {
    const text = scalarValue(condition.value, column);
    checkUuids([text]);

    return `${expression} ${COMPARISON_SQL[operator]} ${context.params.bind(text, cast)}`;
  }

  if (operator === "inArray" || operator === "notInArray") {
    const values = listValue(condition.value, column);
    checkUuids(values);
    const match = `${expression} = ANY(${context.params.bindList(values, cast)})`;

    return operator === "inArray"
      ? match
      : `(${identOf(context, column)} IS NULL OR NOT (${match}))`;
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
  requireValid(column, isNumericText(trimmed));

  return trimmed;
};

const numberCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;
  const identifier = identOf(context, column);
  const bindNumber = (text: string) => context.params.bind(text, numberCast(column, [text]));

  if (isComparison(operator)) {
    const text = scalarValue(condition.value, column);

    return `${identifier} ${COMPARISON_SQL[operator]} ${bindNumber(checkedNumber(column, text))}`;
  }

  if (operator === "isBetween") {
    const { from, to } = rangeValue(condition.value, column);

    return joined([
      from === null ? null : `${identifier} >= ${bindNumber(checkedNumber(column, from))}`,
      to === null ? null : `${identifier} <= ${bindNumber(checkedNumber(column, to))}`,
    ]);
  }

  if (operator === "inArray" || operator === "notInArray") {
    const values = listValue(condition.value, column).map((text) => checkedNumber(column, text));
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
  requireValid(column, text === "true" || text === "false");
  const checked = (operator === "eq") === (text === "true");

  return `${identOf(context, column)} ${checked ? "IS TRUE" : "IS NOT TRUE"}`;
};

type DateValue = { day: string; kind: "day" } | { instant: string; kind: "instant" };

const parseDateValue = (column: PgColumn, text: string) => {
  if (isCalendarDate(text)) {
    return { day: text, kind: "day" } satisfies DateValue;
  }

  if (column.kind === "timestamp" && isIsoTimestamp(text)) {
    return { instant: text, kind: "instant" } satisfies DateValue;
  }

  throw validationError(
    `"${column.column}" expects ${column.kind === "date" ? "a date (YYYY-MM-DD)" : "a date (YYYY-MM-DD) or ISO date-time"}.`,
    column.column,
  );
};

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
  const identifier = identOf(context, column);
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
  const value = context.params.bind(instant, column.cast);

  return `${identOf(context, column)} ${COMPARISON_SQL[operator]} ${value}`;
};

const rangeStart = (context: FilterContext, column: PgColumn, value: DateValue) =>
  value.kind === "day"
    ? `${identOf(context, column)} >= ${dayBounds(context, column, value.day).start}`
    : `${identOf(context, column)} >= ${context.params.bind(value.instant, column.cast)}`;

const rangeEnd = (context: FilterContext, column: PgColumn, value: DateValue) =>
  value.kind === "day"
    ? `${identOf(context, column)} < ${dayBounds(context, column, value.day).end}`
    : `${identOf(context, column)} <= ${context.params.bind(value.instant, column.cast)}`;

const relativeCondition = (context: FilterContext, column: PgColumn, text: string) => {
  const relative = parseRelativeDate(text);

  if (!relative) {
    throw validationError(
      `"${column.column}" expects a relative date like "-7 days" or "2 weeks".`,
      column.column,
    );
  }

  const { unit } = relative;
  const amount = context.params.bind(String(relative.amount), "int4");
  const firstDay = `(${context.today()} + make_interval(${unit} => ${amount}))::date`;
  const nextDay = `(${firstDay} + make_interval(${unit} => 1))::date`;
  const identifier = identOf(context, column);

  return `(${identifier} >= ${dayStart(context, column, firstDay)} AND ${identifier} < ${dayStart(context, column, nextDay)})`;
};

const dateCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;

  if (isComparison(operator)) {
    const value = parseDateValue(column, scalarValue(condition.value, column).trim());

    return value.kind === "day"
      ? dayComparison(context, column, operator, value.day)
      : instantComparison(context, column, operator, value.instant);
  }

  if (operator === "isBetween") {
    const { from, to } = rangeValue(condition.value, column);

    return joined([
      from === null ? null : rangeStart(context, column, parseDateValue(column, from)),
      to === null ? null : rangeEnd(context, column, parseDateValue(column, to)),
    ]);
  }

  if (operator === "isRelativeToToday") {
    return relativeCondition(context, column, scalarValue(condition.value, column));
  }

  throw unsupported(operator, column);
};

const arrayCondition = (context: FilterContext, column: PgColumn, condition: SourceCondition) => {
  const { operator } = condition;

  if (operator !== "inArray" && operator !== "notInArray") {
    throw unsupported(operator, column);
  }

  const values = listValue(condition.value, column);
  const { accepts, expected } = KIND_TEXT[column.kind];

  if (accepts) {
    requireValid(column, values.every(accepts), `values that are ${expected}`);
  }

  const identifier = identOf(context, column);
  const byText = column.kind === "enum" || column.kind === "other" || column.kind === "json";

  const overlap = byText
    ? `${identifier}::text[] && ${context.params.bindList(values, "text")}`
    : `${identifier} && ${context.params.bindList(values, column.cast)}`;

  return operator === "inArray" ? overlap : `(${identifier} IS NULL OR NOT (${overlap}))`;
};

/**
 * Each text validated for its column's kind, so casting it back can't fail. The record service
 * refuses a keyless object first, in its own words (`requireKey`).
 */
export const keyPartsOf = (object: ObjectBinding, recordIds: readonly string[]) => {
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
    const { accepts, expected } = KIND_TEXT[column.kind];

    if (!column.isArray && accepts && !texts.every(accepts)) {
      throw validationError(
        `Invalid record id: "${column.column}" expects ${expected}.`,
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

const pathCondition = (
  context: FilterContext,
  column: PgColumn,
  condition: SourceCondition,
  path: readonly string[],
) => {
  if (column.kind !== "json" || column.isArray) {
    throw validationError(`"${column.column}" isn't json, so it takes no path.`, column.column);
  }

  const { operator } = condition;
  const text = `(${identOf(context, column)} #>> ${context.params.bindList(path, "text")})`;

  switch (operator) {
    case "isEmpty":
    case "isNotEmpty": {
      return `NULLIF(${text}, '') ${operator === "isEmpty" ? "IS NULL" : "IS NOT NULL"}`;
    }

    case "iLike":
    case "notILike":
    case "startsWith":
    case "endsWith": {
      return likeMatch(context, column, condition, text);
    }

    case "eq":
    case "ne": {
      const value = context.params.bind(scalarValue(condition.value, column), "text");

      return `${text} ${COMPARISON_SQL[operator]} ${value}`;
    }

    default: {
      throw unsupported(operator, column);
    }
  }
};

const columnCondition = (context: FilterContext, condition: SourceCondition) => {
  const column = columnOf(context.object, condition.column);
  const { operator } = condition;

  if (condition.path !== undefined) {
    return pathCondition(context, column, condition, condition.path);
  }

  if (operator === "isEmpty" || operator === "isNotEmpty") {
    return emptiness(context, column, operator === "isEmpty");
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

// WARNING: in the subquery an unqualified column the target lacks resolves to the outer table's: name each by the alias.
const relatedCondition = (context: FilterContext, { condition, on, target }: RelatedCondition) => {
  const outer = context.qualifier ?? tableOf(context.object);
  const inner: FilterContext = { ...context, object: target, qualifier: RELATED_ALIAS };

  const links = on.map(
    (link) =>
      `${identOf(inner, columnOf(target, link.target))} = ${outer}.${quoteIdent(columnOf(context.object, link.column).column)}`,
  );

  return `EXISTS (SELECT 1 FROM ${tableOf(target)} AS ${RELATED_ALIAS} WHERE ${[...links, columnCondition(inner, condition)].join(" AND ")})`;
};

/** On lines of its own, so a trailing `--` comment can't swallow the parenthesis that closes it. */
export const sqlConditionText = (condition: SqlCondition) => `(\n${condition.sql}\n)`;

const entryCondition = (
  context: FilterContext,
  entry: RelatedCondition | SourceCondition | SourceFilter | SqlCondition,
) => {
  if ("sql" in entry) {
    return sqlConditionText(entry);
  }

  if ("conditions" in entry) {
    return compileFilter(context, entry);
  }

  return "target" in entry ? relatedCondition(context, entry) : columnCondition(context, entry);
};

export const compileFilter: (
  context: FilterContext,
  filter: SourceFilter | null,
) => string | null = (context: FilterContext, filter: SourceFilter | null) => {
  if (!filter) {
    return null;
  }

  return joined(
    filter.conditions.map((entry) => entryCondition(context, entry)),
    filter.join === "or" ? " OR " : " AND ",
  );
};

/** Text to find with no column to find it in matches nothing, never every row. */
export const compileSearch = (context: FilterContext, search: ListQuery["search"]) => {
  const text = search?.text.trim() ?? "";

  if (!search || text === "") {
    return null;
  }

  if (search.columns.length === 0) {
    return "FALSE";
  }

  if (text.length > MAX_SEARCH_LENGTH) {
    throw validationError(`Search text is too long (max ${MAX_SEARCH_LENGTH} characters).`);
  }

  const pattern = context.params.bind(`%${escapeLike(text)}%`, "text");

  const matches = search.columns.map((name) => {
    const column = columnOf(context.object, name);

    return `${quoteIdent(column.column)}::text ILIKE ${pattern} ESCAPE '${LIKE_ESCAPE}'`;
  });

  return joined(matches, " OR ");
};
