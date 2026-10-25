import { z } from "zod";

import type { FilterVariant } from "./attribute-schema";

/**
 * The one filter vocabulary: tablecn's data-table operators plus startsWith/endsWith. The grid's
 * menus emit it, the Postgres compiler consumes it, agents and MCP send it.
 */
export const FILTER_OPERATORS = [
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

const LIST_OPERATORS: ReadonlySet<FilterOperator> = new Set(["inArray", "notInArray"]);
const VALUELESS_OPERATORS: ReadonlySet<FilterOperator> = new Set(["isEmpty", "isNotEmpty"]);

/**
 * One condition. `value` is always text (dates `YYYY-MM-DD`, booleans `"true"`/`"false"`,
 * relative dates `"<n> days|weeks|months"` with a sign for the past, e.g. `"-7 days"`);
 * `isBetween` takes a two-element array, `inArray`/`notInArray` a list.
 */
export const filterConditionSchema = z
  .object({
    attributeId: z.uuid(),
    operator: filterOperatorSchema,
    value: z.union([z.string().max(1000), z.array(z.string().max(1000)).max(100)]).default(""),
  })
  .superRefine((condition, ctx) => {
    const { operator, value } = condition;
    if (VALUELESS_OPERATORS.has(operator)) {
      return;
    }
    if (operator === "isBetween") {
      if (!Array.isArray(value) || value.length !== 2) {
        ctx.addIssue({ code: "custom", message: "isBetween takes [from, to]", path: ["value"] });
      }
      return;
    }
    if (LIST_OPERATORS.has(operator)) {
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
    }
  });
export type FilterCondition = z.infer<typeof filterConditionSchema>;

export const filterJoinSchema = z.enum(["and", "or"]);
export type FilterJoin = z.infer<typeof filterJoinSchema>;

export const filterGroupSchema = z.object({
  conditions: z.array(filterConditionSchema).max(50),
  join: filterJoinSchema.default("and"),
});
export type FilterGroup = z.infer<typeof filterGroupSchema>;

export const sortDirectionSchema = z.enum(["asc", "desc"]);
export type SortDirection = z.infer<typeof sortDirectionSchema>;

export const sortItemSchema = z.object({
  attributeId: z.uuid(),
  direction: sortDirectionSchema.default("asc"),
});
export type SortItem = z.infer<typeof sortItemSchema>;

export const sortListSchema = z.array(sortItemSchema).max(5);
