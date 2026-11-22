import { z } from "zod";

import type { FilterVariant } from "./attribute-schema";
import { attributeRefSchema } from "./ref-schema";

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

export const operatorsFor = (type: string, variant: FilterVariant) =>
  type === "record_reference" ? REFERENCE_OPERATORS : OPERATORS_BY_VARIANT[variant];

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

/** Must match the compiler: `relativeCondition` in the service's `compile-filter.ts`. */
export const RELATIVE_DATE_HELP =
  'isRelativeToToday takes "<n> days|weeks|months" (n may be negative) and matches one window of that unit starting n units from today: "-7 days" is the single day 7 days ago (not the last 7 days), "0 days" is today, "1 week" is the 7 days starting a week from today, "-1 month" is the month before today. For a range such as "the last 7 days", use isBetween with explicit dates [from, to].';

const scalarText = z.union([z.string().max(1000), z.number(), z.boolean()]).transform(String);

const filterValueSchema = z.union([scalarText, z.array(scalarText).max(100)]);

type FilterValue = z.infer<typeof filterValueSchema>;

const LIST_OPERATORS: ReadonlySet<FilterOperator> = new Set(["inArray", "notInArray"]);
const VALUELESS_OPERATORS: ReadonlySet<FilterOperator> = new Set(["isEmpty", "isNotEmpty"]);

export const isValuelessOperator = (operator: FilterOperator) => VALUELESS_OPERATORS.has(operator);

export const isListOperator = (operator: FilterOperator) => LIST_OPERATORS.has(operator);

export type ConditionNeed = "range" | "relativeDate" | "value";

export type ConditionStatus = { kind: "active" } | { kind: "incomplete"; needs: ConditionNeed };

/** Follows the word "needs"; the grid's hint and the schema's refusal share it. */
export const CONDITION_NEEDS: Record<ConditionNeed, string> = {
  range: "a from or to value",
  relativeDate: 'a relative date such as "-7 days"',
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
  value,
}: {
  operator: FilterOperator;
  value: FilterValue;
}) => {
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
  attributeId: string;
  operator: FilterOperator;
  value: FilterValue;
}

const conditionProblem = ({ attributeId, operator, value }: ParsedCondition) => {
  const status = conditionStatus({ operator, value });

  if (status.kind === "incomplete") {
    return `${attributeId} ${operator} needs ${CONDITION_NEEDS[status.needs]}`;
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
    attributeId: attributeRefSchema,
    operator: filterOperatorSchema.describe(
      "How the field compares with value; iLike is contains, ignoring case. workspace_describe lists the ones each field takes",
    ),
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

/** `attributeRefSchema` where a caller names fields, `attributeIdSchema` where it's stored. */
export const filterGroupOf = (attributeId: z.ZodString) =>
  z.object({
    conditions: z
      .array(filterConditionSchema.safeExtend({ attributeId }))
      .max(MAX_FILTER_CONDITIONS)
      .describe("Conditions on the object's fields; none matches every record"),
    join: filterJoinSchema.default("and"),
  });

export const filterGroupSchema = filterGroupOf(attributeRefSchema);

export type FilterGroup = z.infer<typeof filterGroupSchema>;

/** A draft minus its incomplete conditions: what a query sends and a view stores. */
export const activeFilterGroup = (group: FilterGroup) => ({
  conditions: group.conditions.filter((condition) => conditionStatus(condition).kind === "active"),
  join: group.join,
});

export const sortDirectionSchema = z
  .enum(["asc", "desc"])
  .describe("asc: smallest, earliest or A first; desc: the reverse");

export type SortDirection = z.infer<typeof sortDirectionSchema>;

const sortItemSchema = z.object({
  attributeId: attributeRefSchema,
  direction: sortDirectionSchema.default("asc"),
});

export type SortItem = z.infer<typeof sortItemSchema>;

export const MAX_SORTS = 5;

export const sortListOf = (attributeId: z.ZodString) =>
  z.array(sortItemSchema.extend({ attributeId })).max(MAX_SORTS);

export const sortListSchema = sortListOf(attributeRefSchema);
