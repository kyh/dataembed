import type { AttributeConfig, FilterVariant } from "../field/field-schema";
import type { FilterCondition } from "./filter-schema";
import { operatorsFor } from "./filter-schema";
import { isCalendarDate } from "../value/value-schema";
import { isIsoTimestamp, isNumericText } from "../value/value-text";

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

const isValueAllowed = (variant: FilterVariant, condition: FilterCondition) => {
  const check = VALUE_CHECKS[variant];

  if (!check || condition.operator === "isRelativeToToday") {
    return true;
  }

  return valuesOf(condition).every((value) => value.trim() === "" || check(value));
};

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

export const keptCondition = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => {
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
