/**
 * Which filter conditions an attribute accepts: its field type's filter variant decides the
 * operators (references also take record-id equality), and number, boolean and date variants
 * decide which values make sense. The record service enforces this on every query; saved views
 * use it to drop conditions an attribute no longer supports (its type changed upstream).
 */
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition, FilterOperator } from "@repo/contract/crm/filter-schema";
import { OPERATORS_BY_VARIANT } from "@repo/contract/crm/filter-schema";

import { isIsoDate, isIsoTimestamp, isNumericText } from "../datasource/postgres/normalize";

/** Operators a reference attribute accepts beyond its variant's (value: a target record id). */
const REFERENCE_OPERATORS: ReadonlySet<FilterOperator> = new Set([
  "eq",
  "ne",
  "inArray",
  "notInArray",
]);

/** Whether an attribute of `type` with filter `variant` can be filtered with `operator`. */
export const isOperatorAllowed = (type: string, variant: FilterVariant, operator: FilterOperator) =>
  OPERATORS_BY_VARIANT[variant].includes(operator) ||
  (type === "record_reference" && REFERENCE_OPERATORS.has(operator));

const VALUE_CHECKS: Partial<Record<FilterVariant, (text: string) => boolean>> = {
  boolean: (text) => text === "true" || text === "false",
  date: (text) => isIsoDate(text) || isIsoTimestamp(text),
  number: (text) => isNumericText(text.trim()),
};

/**
 * Whether a condition's values fit the variant: numbers for number filters, `true`/`false` for
 * booleans, ISO dates for date comparisons (relative dates are checked when compiled). Empty
 * values always fit (the condition is ignored).
 */
export const isValueAllowed = (variant: FilterVariant, condition: FilterCondition) => {
  const check = VALUE_CHECKS[variant];
  if (!check || condition.operator === "isRelativeToToday") {
    return true;
  }
  const values = Array.isArray(condition.value) ? condition.value : [condition.value];
  return values.every((value) => value.trim() === "" || check(value));
};
