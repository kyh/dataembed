/**
 * Which filter conditions an attribute accepts: its field type's filter variant decides the
 * operators (references take record-id equality instead, `operatorsFor`), number, boolean and
 * date variants decide which values make sense, and a select with options takes only their
 * values. The record service refuses any other condition with what the attribute does take;
 * saved views and the grid's draft drop what an attribute no longer supports (its type changed
 * upstream, an option was removed) rather than fail.
 */
import type { AttributeConfig, FilterVariant } from "./attribute-schema";
import type { FilterCondition } from "./filter-schema";
import { operatorsFor } from "./filter-schema";
import { isCalendarDate } from "./value-schema";
import { isIsoTimestamp, isNumericText } from "./value-text";

/** What a filter is checked against: the attribute's type and config. */
export interface FilterTarget {
  config: AttributeConfig;
  type: string;
}

const VALUE_CHECKS: Partial<Record<FilterVariant, (text: string) => boolean>> = {
  boolean: (text) => text === "true" || text === "false",
  date: (text) => isCalendarDate(text) || isIsoTimestamp(text),
  number: (text) => isNumericText(text.trim()),
};

const valuesOf = (condition: FilterCondition) =>
  Array.isArray(condition.value) ? condition.value : [condition.value];

/** The values a select or multi-select with options takes; null when any value is (free-form). */
const optionValuesOf = (target: FilterTarget, variant: FilterVariant) => {
  const options = target.config.options ?? [];
  return (variant === "select" || variant === "multiSelect") && options.length > 0
    ? new Set(options.map((option) => option.value))
    : null;
};

export const isOperatorAllowed = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => operatorsFor(target.type, variant).includes(condition.operator);

/**
 * Whether a condition's values fit the variant: numbers for number filters, `true`/`false` for
 * booleans, ISO dates for date comparisons (relative dates are checked when compiled). Empty
 * values always fit (the condition is ignored).
 */
const isValueAllowed = (variant: FilterVariant, condition: FilterCondition) => {
  const check = VALUE_CHECKS[variant];
  if (!check || condition.operator === "isRelativeToToday") {
    return true;
  }
  return valuesOf(condition).every((value) => value.trim() === "" || check(value));
};

/** The condition's values a select with options doesn't have (none for any other attribute). */
export const unknownOptions = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  const options = optionValuesOf(target, variant);
  return options
    ? valuesOf(condition).filter((value) => value.trim() !== "" && !options.has(value))
    : [];
};

/**
 * The condition as a saved view keeps it: null when the attribute no longer takes its operator
 * or its values, without the values of options since removed (null when none is left).
 */
export const keptCondition = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
): FilterCondition | null => {
  if (!isOperatorAllowed(target, variant, condition) || !isValueAllowed(variant, condition)) {
    return null;
  }
  const unknown = new Set(unknownOptions(target, variant, condition));
  if (unknown.size === 0) {
    return condition;
  }
  if (!Array.isArray(condition.value)) {
    return null;
  }
  const value = condition.value.filter((item) => !unknown.has(item));
  return value.length > 0 ? { ...condition, value } : null;
};
