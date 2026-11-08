import { z } from "zod";

import type { FilterVariant } from "./attribute-schema";
import { attributeRefSchema } from "./ref-schema";

/**
 * The one filter vocabulary: tablecn's data-table operators plus startsWith/endsWith. The grid's
 * menus emit it, the Postgres compiler consumes it, agents and MCP send it.
 */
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

/** Operators offered per variant; the first is the default. */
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

/**
 * What a reference attribute's filter takes: whether it is empty, and equality with the id of a
 * record it points at (one, or a list).
 */
export const REFERENCE_OPERATORS: readonly FilterOperator[] = [
  "eq",
  "ne",
  "inArray",
  "notInArray",
  "isEmpty",
  "isNotEmpty",
];

/** The operators an attribute of `type` with filter `variant` takes. */
export const operatorsFor = (type: string, variant: FilterVariant): readonly FilterOperator[] =>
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

/** The units of an `isRelativeToToday` value (`"-7 days"`), each also read in the singular. */
export const RELATIVE_DATE_UNITS = ["days", "weeks", "months"] as const;
export type RelativeDateUnit = (typeof RELATIVE_DATE_UNITS)[number];

const RELATIVE_DATE_PATTERN = /^(?<amount>[+-]?\d{1,4})\s+(?<unit>day|week|month)s?$/u;

/**
 * An `isRelativeToToday` value as the grid edits it and the compiler reads it: `"-7 days"`,
 * `"+2 weeks"`, `"1 month"` (a signed count of at most four digits, then a unit, singular or
 * plural). Null for anything else.
 */
export const parseRelativeDate = (
  text: string,
): { amount: number; unit: RelativeDateUnit } | null => {
  const groups = RELATIVE_DATE_PATTERN.exec(text.trim())?.groups;
  const unit = RELATIVE_DATE_UNITS.find((candidate) => candidate === `${groups?.unit ?? ""}s`);
  return groups && unit ? { amount: Number(groups.amount), unit } : null;
};

/** The value `parseRelativeDate` reads back as `amount` `unit`s (`"-7 days"`). */
export const formatRelativeDate = (amount: number, unit: RelativeDateUnit): string =>
  `${Math.trunc(amount)} ${unit}`;

/**
 * What `isRelativeToToday` matches, exactly as the compiler does it (`relativeCondition` in the
 * service's `compile-filter.ts`): one window of the unit, starting n units from today.
 */
export const RELATIVE_DATE_HELP =
  'isRelativeToToday takes "<n> days|weeks|months" (n may be negative) and matches one window of that unit starting n units from today: "-7 days" is the single day 7 days ago (not the last 7 days), "0 days" is today, "1 week" is the 7 days starting a week from today, "-1 month" is the month before today. For a range such as "the last 7 days", use isBetween with explicit dates [from, to].';

/** A filter value as sent: text, or a number or boolean, which is read as its text. */
const scalarText = z.union([z.string().max(1000), z.number(), z.boolean()]).transform(String);

/** A condition's value: one scalar, or a list of them; always text once parsed. */
const filterValueSchema = z.union([scalarText, z.array(scalarText).max(100)]);

const LIST_OPERATORS: ReadonlySet<FilterOperator> = new Set(["inArray", "notInArray"]);
const VALUELESS_OPERATORS: ReadonlySet<FilterOperator> = new Set(["isEmpty", "isNotEmpty"]);

/** `isEmpty` / `isNotEmpty` take no value. */
export const isValuelessOperator = (operator: FilterOperator) => VALUELESS_OPERATORS.has(operator);

/** `inArray` / `notInArray` take a list of values. */
export const isListOperator = (operator: FilterOperator) => LIST_OPERATORS.has(operator);

/**
 * One condition. `value` is text once parsed (numbers and booleans become their text; dates
 * `YYYY-MM-DD`, booleans `"true"`/`"false"`, relative dates `"<n> days|weeks|months"` with a sign
 * for the past, e.g. `"-7 days"`); `isBetween` takes a two-element array, `inArray`/`notInArray`
 * a list.
 */
export const filterConditionSchema = z
  .object({
    attributeId: attributeRefSchema,
    operator: filterOperatorSchema,
    value: filterValueSchema
      .default("")
      .describe(
        'Text, a number or a boolean; a list for inArray/notInArray; [from, to] for isBetween (both ends included); none for isEmpty/isNotEmpty. Dates are YYYY-MM-DD; isRelativeToToday takes "<n> days|weeks|months" (workspace_describe\'s dateFilters says what it matches).',
      ),
  })
  .superRefine((condition, ctx) => {
    const { operator, value } = condition;
    if (isValuelessOperator(operator)) {
      return;
    }
    if (operator === "isBetween") {
      if (!Array.isArray(value) || value.length !== 2) {
        ctx.addIssue({ code: "custom", message: "isBetween takes [from, to]", path: ["value"] });
      }
      return;
    }
    if (isListOperator(operator)) {
      if (!Array.isArray(value) || value.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: `${operator} takes a non-empty list`,
          path: ["value"],
        });
      }
      return;
    }
    if (Array.isArray(value)) {
      ctx.addIssue({
        code: "custom",
        message: `${operator} takes a single value`,
        path: ["value"],
      });
      return;
    }
    if (operator === "isRelativeToToday" && value.trim() !== "" && !parseRelativeDate(value)) {
      ctx.addIssue({
        code: "custom",
        message: 'isRelativeToToday takes "<n> days|weeks|months", e.g. "-7 days"',
        path: ["value"],
      });
    }
  });
export type FilterCondition = z.infer<typeof filterConditionSchema>;

export const filterJoinSchema = z.enum(["and", "or"]);
export type FilterJoin = z.infer<typeof filterJoinSchema>;

/** At most this many conditions in one filter. */
export const MAX_FILTER_CONDITIONS = 50;

export const filterGroupSchema = z.object({
  conditions: z.array(filterConditionSchema).max(MAX_FILTER_CONDITIONS),
  join: filterJoinSchema.default("and"),
});
export type FilterGroup = z.infer<typeof filterGroupSchema>;

export const sortDirectionSchema = z.enum(["asc", "desc"]);
export type SortDirection = z.infer<typeof sortDirectionSchema>;

const sortItemSchema = z.object({
  attributeId: attributeRefSchema,
  direction: sortDirectionSchema.default("asc"),
});
export type SortItem = z.infer<typeof sortItemSchema>;

/** At most this many sorts at once. */
export const MAX_SORTS = 5;

export const sortListSchema = z.array(sortItemSchema).max(MAX_SORTS);
