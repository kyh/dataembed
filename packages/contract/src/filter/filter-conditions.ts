import type { FieldConfig, FilterVariant } from "../field/field-schema.ts";
import { isCalendarDate } from "../value/value-schema.ts";
import { isIsoTimestamp, isNumericText } from "../value/value-text.ts";
import type { FilterCondition } from "./filter-schema.ts";
import { conditionOperatorsFor } from "./filter-schema.ts";

export interface FilterTarget {
  config: FieldConfig;
  type: string;
}

const VALUE_CHECKS: Partial<Record<FilterVariant, (text: string) => boolean>> = {
  boolean: (text) => text === "true" || text === "false",
  date: (text) => isCalendarDate(text) || isIsoTimestamp(text),
  number: (text) => isNumericText(text.trim()),
};

const valuesOf = (condition: FilterCondition) =>
  Array.isArray(condition.value) ? condition.value : [condition.value];

const optionValuesOf = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  const options = target.config.options ?? [];
  const takesOptions = variant === "select" || variant === "multiSelect";

  return takesOptions && condition.path === undefined && options.length > 0
    ? new Set(options.map((option) => option.value))
    : null;
};

export const isOperatorAllowed = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => conditionOperatorsFor(target.type, variant, condition).includes(condition.operator);

const isValueAllowed = (variant: FilterVariant, condition: FilterCondition) => {
  const check = VALUE_CHECKS[variant];

  if (!check || condition.operator === "isRelativeToToday" || condition.path !== undefined) {
    return true;
  }

  return valuesOf(condition).every((value) => value.trim() === "" || check(value));
};

export const unknownOptions = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  const options = optionValuesOf(target, variant, condition);

  return options
    ? valuesOf(condition).filter((value) => value.trim() !== "" && !options.has(value))
    : [];
};

/**
 * A condition on a field of the record a reference points to is kept while the field is a
 * reference: the record service checks it against that object's fields, which these aren't.
 */
export const keptCondition = (
  target: FilterTarget,
  variant: FilterVariant,
  condition: FilterCondition,
) => {
  if (condition.related !== undefined) {
    return target.type === "record_reference" ? condition : null;
  }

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
