import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref";
import type { FilterVariant } from "../field/field-schema";
import { isSqlCondition, sqlConditionProblem, sqlConditionSchema } from "./sql-condition";

const FILTER_OPERATORS = [
  "iLike",
  "notILike",
  "startsWith",
  "endsWith",
  "eq",
  "ne",
  "inArray",
  "notInArray",
  "lt",
  "lte",
  "gt",
  "gte",
  "isBetween",
  "isRelativeToToday",
  "isEmpty",
  "isNotEmpty",
] as const;

export const filterOperatorSchema = z.enum(FILTER_OPERATORS);

export type FilterOperator = z.infer<typeof filterOperatorSchema>;

/** The first is the default. */
export const OPERATORS_BY_VARIANT: Record<FilterVariant, readonly FilterOperator[]> = {
  boolean: ["eq", "ne"],
  date: [
    "eq",
    "ne",
    "lt",
    "gt",
    "lte",
    "gte",
    "isBetween",
    "isRelativeToToday",
    "isEmpty",
    "isNotEmpty",
  ],
  multiSelect: ["inArray", "notInArray", "isEmpty", "isNotEmpty"],
  none: ["isEmpty", "isNotEmpty"],
  number: ["eq", "ne", "lt", "lte", "gt", "gte", "isBetween", "isEmpty", "isNotEmpty"],
  select: ["inArray", "notInArray", "eq", "ne", "isEmpty", "isNotEmpty"],
  text: ["iLike", "notILike", "startsWith", "endsWith", "eq", "ne", "isEmpty", "isNotEmpty"],
};

export const REFERENCE_OPERATORS: readonly FilterOperator[] = [
  "eq",
  "ne",
  "inArray",
  "notInArray",
  "isEmpty",
  "isNotEmpty",
];

const operatorsFor = (type: string, variant: FilterVariant) =>
  type === "record_reference" ? REFERENCE_OPERATORS : OPERATORS_BY_VARIANT[variant];

/** The type whose fields take a `path`: the condition is on the text at those keys. */
export const JSON_PATH_TYPE = "json";

export const JSON_PATH_OPERATORS: readonly FilterOperator[] = OPERATORS_BY_VARIANT.text;

/** How the filter menu words emptiness on a path. */
export const JSON_PATH_OPERATOR_LABELS: Partial<Record<FilterOperator, string>> = {
  isEmpty: "does not exist",
  isNotEmpty: "exists",
};

/** What a condition on a field of this type takes: on a path, the text at it. */
export const conditionOperatorsFor = (
  type: string,
  variant: FilterVariant,
  { path }: { path?: readonly string[] },
) => {
  if (path === undefined) {
    return operatorsFor(type, variant);
  }

  return type === JSON_PATH_TYPE ? JSON_PATH_OPERATORS : [];
};

export const FILTER_OPERATOR_LABELS: Record<FilterOperator, string> = {
  endsWith: "ends with",
  eq: "is",
  gt: "is greater than",
  gte: "is greater than or equal to",
  iLike: "contains",
  inArray: "is any of",
  isBetween: "is between",
  isEmpty: "is empty",
  isNotEmpty: "is not empty",
  isRelativeToToday: "is relative to today",
  lt: "is less than",
  lte: "is less than or equal to",
  ne: "is not",
  notILike: "does not contain",
  notInArray: "is none of",
  startsWith: "starts with",
};

export const RELATIVE_DATE_UNITS = ["days", "weeks", "months"] as const;

export type RelativeDateUnit = (typeof RELATIVE_DATE_UNITS)[number];

const RELATIVE_DATE_PATTERN = /^(?<amount>[+-]?\d{1,4})\s+(?<unit>day|week|month)s?$/u;

export const parseRelativeDate = (text: string) => {
  const groups = RELATIVE_DATE_PATTERN.exec(text.trim())?.groups;
  const unit = RELATIVE_DATE_UNITS.find((candidate) => candidate === `${groups?.unit ?? ""}s`);

  return groups && unit ? { amount: Number(groups.amount), unit } : null;
};

export const formatRelativeDate = (amount: number, unit: RelativeDateUnit) =>
  `${Math.trunc(amount)} ${unit}`;

/** Served once in `workspace.describe`, so the tools that take a filter needn't repeat it. */
export const NESTED_FILTER_HELP =
  'A condition can reach inside a field. On a json field, path names the keys to a value and the condition is on its text: { field: "address", path: ["city"], operator: "eq", value: "Berlin" }; isNotEmpty: the path holds a value. On a reference, related names a field of the record it points at, and operator and value apply to that field: people whose company is in software is { field: "company", related: "industry", operator: "eq", value: "software" }.';

/** Must match the compiler: `relativeCondition` in the service's `compile-filter.ts`. */
export const RELATIVE_DATE_HELP =
  'isRelativeToToday takes "<n> days|weeks|months" (n may be negative) and matches one window of that unit starting n units from today: "-7 days" is the single day 7 days ago (not the last 7 days), "0 days" is today, "1 week" is the 7 days starting a week from today, "-1 month" is the month before today. For a range such as "the last 7 days", use isBetween with explicit dates [from, to].';

const scalarText = z.union([z.string().max(1000), z.number(), z.boolean()]).transform(String);

export const filterValueSchema = z.union([scalarText, z.array(scalarText).max(100)]);

type FilterValue = z.infer<typeof filterValueSchema>;

const LIST_OPERATORS: ReadonlySet<FilterOperator> = new Set(["inArray", "notInArray"]);
const VALUELESS_OPERATORS: ReadonlySet<FilterOperator> = new Set(["isEmpty", "isNotEmpty"]);

export const isValuelessOperator = (operator: FilterOperator) => VALUELESS_OPERATORS.has(operator);

export const isListOperator = (operator: FilterOperator) => LIST_OPERATORS.has(operator);

export type ConditionNeed = "path" | "range" | "relativeDate" | "sql" | "value";

export type ConditionStatus = { kind: "active" } | { kind: "incomplete"; needs: ConditionNeed };

/** Follows the word "needs"; the grid's hint and the schema's refusal share it. */
export const CONDITION_NEEDS: Record<ConditionNeed, string> = {
  path: "a path such as address.city",
  range: "a from or to value",
  relativeDate: 'a relative date such as "-7 days"',
  sql: "an expression such as amount > 1000",
  value: "a value",
};

const ACTIVE: ConditionStatus = { kind: "active" };

const incomplete = (needs: ConditionNeed) =>
  ({ kind: "incomplete", needs }) satisfies ConditionStatus;

/**
 * Where a row of the grid's draft stands: a person picks the field and the operator before the
 * value, so a draft holds conditions that filter nothing yet. A blank is no value (isBetween's ends
 * trimmed, one blank end leaving that side open), and so is a relative date that doesn't parse; any
 * other value that is there but malformed is active, for the record service to refuse.
 */
export const conditionStatus = ({
  operator,
  path,
  value,
}: {
  operator: FilterOperator;
  path?: readonly string[];
  value: FilterValue;
}) => {
  if (path !== undefined && !path.some((key) => key !== "")) {
    return incomplete("path");
  }

  if (isValuelessOperator(operator)) {
    return ACTIVE;
  }

  const values = Array.isArray(value) ? value : [value];

  if (operator === "isBetween") {
    return values.some((end) => end.trim() !== "") ? ACTIVE : incomplete("range");
  }

  if (operator === "isRelativeToToday") {
    return parseRelativeDate(values[0] ?? "") === null ? incomplete("relativeDate") : ACTIVE;
  }

  return values.some((item) => item !== "") ? ACTIVE : incomplete("value");
};

interface ParsedCondition {
  field: string;
  operator: FilterOperator;
  path?: readonly string[];
  value: FilterValue;
}

const conditionProblem = ({ field, operator, path, value }: ParsedCondition) => {
  const status = conditionStatus({ operator, path, value });

  if (status.kind === "incomplete") {
    return `${field} ${operator} needs ${CONDITION_NEEDS[status.needs]}`;
  }

  if (isValuelessOperator(operator)) {
    return null;
  }

  if (operator === "isBetween") {
    return Array.isArray(value) && value.length === 2 ? null : "isBetween takes [from, to]";
  }

  if (isListOperator(operator)) {
    return Array.isArray(value) ? null : `${operator} takes a non-empty list`;
  }

  return Array.isArray(value) ? `${operator} takes a single value` : null;
};

/**
 * A condition that filters: one missing its value is refused, never read as matching every record
 * (a draft sends `activeFilterGroup`). An operator that takes no value parses with "".
 */
export const filterConditionSchema = z
  .object({
    field: fieldRefSchema,
    operator: filterOperatorSchema.describe(
      "How the field compares with value; iLike is contains, ignoring case. workspace_describe lists the ones each field takes",
    ),
    path: z.array(z.string().max(200)).max(16).optional().describe("json: keys into it"),
    related: z.string().trim().max(200).optional().describe("reference: its target's field"),
    value: filterValueSchema
      .default("")
      .describe(
        'A list for inArray/notInArray, [from, to] for isBetween (both included), none for isEmpty/isNotEmpty. Dates YYYY-MM-DD; isRelativeToToday takes "<n> days|weeks|months"',
      ),
  })
  .superRefine((condition, ctx) => {
    const problem = conditionProblem(condition);

    if (problem !== null) {
      ctx.addIssue({ code: "custom", message: problem, path: ["value"] });
    }
  });

export type FilterCondition = z.infer<typeof filterConditionSchema>;

export const filterJoinSchema = z
  .enum(["and", "or"])
  .describe("and: a record matches every condition; or: any one of them");

export type FilterJoin = z.infer<typeof filterJoinSchema>;

export const MAX_FILTER_CONDITIONS = 50;

/**
 * `fieldRefSchema` where a caller names fields, `fieldIdSchema` where it's stored. A condition is
 * a field's or a SQL expression's: only reads and the views they start from take one.
 */
export const filterGroupOf = (field: z.ZodString) =>
  z.object({
    conditions: z
      .array(z.union([filterConditionSchema.safeExtend({ field }), sqlConditionSchema]))
      .max(MAX_FILTER_CONDITIONS)
      .describe("Conditions on the object's fields; none matches every record"),
    join: filterJoinSchema.default("and"),
  });

export const filterGroupSchema = filterGroupOf(fieldRefSchema);

export type FilterGroup = z.infer<typeof filterGroupSchema>;

export type FilterEntry = FilterGroup["conditions"][number];

export type EntryStatus = ConditionStatus | { kind: "refused"; problem: string };

/**
 * A SQL condition stands once it holds text the schema takes (`sqlConditionProblem`); whether it
 * runs is Postgres's to say.
 */
export const entryStatus = (entry: FilterEntry) => {
  if (!isSqlCondition(entry)) {
    return conditionStatus(entry);
  }

  if (entry.sql.trim() === "") {
    return incomplete("sql");
  }

  const problem = sqlConditionProblem(entry.sql);

  return problem === null ? ACTIVE : ({ kind: "refused", problem } satisfies EntryStatus);
};

/** A draft minus its incomplete conditions: what a query sends and a view stores. */
export const activeFilterGroup = (group: FilterGroup) => ({
  conditions: group.conditions.filter((condition) => entryStatus(condition).kind === "active"),
  join: group.join,
});

export const sortDirectionSchema = z
  .enum(["asc", "desc"])
  .describe("asc: smallest, earliest or A first; desc: the reverse");

export type SortDirection = z.infer<typeof sortDirectionSchema>;

const sortItemSchema = z.object({
  direction: sortDirectionSchema.default("asc"),
  field: fieldRefSchema,
});

export type SortItem = z.infer<typeof sortItemSchema>;

export const MAX_SORTS = 5;

export const sortListOf = (field: z.ZodString) =>
  z.array(sortItemSchema.extend({ field })).max(MAX_SORTS);

export const sortListSchema = sortListOf(fieldRefSchema);
