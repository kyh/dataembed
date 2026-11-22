import type { FilterVariant } from "@repo/contract/field/field-schema";
import type { FilterCondition, FilterOperator } from "@repo/contract/filter/filter-schema";
import {
  isListOperator,
  isValuelessOperator,
  OPERATORS_BY_VARIANT,
  parseRelativeDate,
} from "@repo/contract/filter/filter-schema";

import type { CellSelectOption, SvgIcon } from "./data-grid-types";

/** A field of the current object that the filter menu can target. */
export interface FilterField {
  icon?: SvgIcon;
  /** The field id; becomes `FilterCondition.attributeId`. */
  id: string;
  label: string;
  /** Options for `select` / `multiSelect` fields. */
  options?: CellSelectOption[];
  variant: FilterVariant;
}

/** Reshapes a value for a new operator, keeping what still makes sense. */
export const coerceFilterValue = (operator: FilterOperator, value: FilterCondition["value"]) => {
  if (isValuelessOperator(operator)) {
    return "" satisfies FilterCondition["value"];
  }

  const values = Array.isArray(value) ? value : [value];

  if (isListOperator(operator)) {
    return values.filter((item) => item !== "");
  }

  if (operator === "isBetween") {
    return [values[0] ?? "", values[1] ?? ""] satisfies FilterCondition["value"];
  }

  if (operator === "isRelativeToToday") {
    return (values.find((item) => parseRelativeDate(item) !== null) ??
      "") satisfies FilterCondition["value"];
  }

  return (values.find((item) => item !== "" && parseRelativeDate(item) === null) ??
    "") satisfies FilterCondition["value"];
};

/** A fresh condition for a field: its first operator and an empty value. */
export const getDefaultFilterCondition = (field: FilterField) => {
  const [operator = "isEmpty"] = OPERATORS_BY_VARIANT[field.variant];

  return { attributeId: field.id, operator, value: coerceFilterValue(operator, "") };
};
