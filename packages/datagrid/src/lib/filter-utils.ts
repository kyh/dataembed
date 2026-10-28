import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type {
  FilterCondition,
  FilterGroup,
  FilterOperator,
} from "@repo/contract/crm/filter-schema";
import {
  isListOperator,
  isValuelessOperator,
  OPERATORS_BY_VARIANT,
  parseRelativeDate,
} from "@repo/contract/crm/filter-schema";

import type { CellSelectOption, SvgIcon } from "./data-grid-types";

/**
 * Helpers for the contract's filter AST (`FilterGroup` / `FilterCondition`), shared by the
 * filter menu and by callers that turn menu state into a query. The grammar (operators per
 * variant, relative dates, limits) is the contract's.
 */

/** A field the filter menu can target: one attribute of the current object. */
export interface FilterField {
  icon?: SvgIcon;
  /** The attribute id; becomes `FilterCondition.attributeId`. */
  id: string;
  label: string;
  /** Options for `select` / `multiSelect` fields. */
  options?: CellSelectOption[];
  variant: FilterVariant;
}

/** Reshapes a value for a new operator, keeping what still makes sense. */
export const coerceFilterValue = (
  operator: FilterOperator,
  value: FilterCondition["value"],
): FilterCondition["value"] => {
  if (isValuelessOperator(operator)) {
    return "";
  }
  const values = Array.isArray(value) ? value : [value];
  if (isListOperator(operator)) {
    return values.filter((item) => item !== "");
  }
  if (operator === "isBetween") {
    return [values[0] ?? "", values[1] ?? ""];
  }
  if (operator === "isRelativeToToday") {
    return values.find((item) => parseRelativeDate(item) !== null) ?? "";
  }
  return values.find((item) => item !== "" && parseRelativeDate(item) === null) ?? "";
};

/** A fresh condition for a field: its first operator and an empty value. */
export const getDefaultFilterCondition = (field: FilterField): FilterCondition => {
  const [operator = "isEmpty"] = OPERATORS_BY_VARIANT[field.variant];
  return { attributeId: field.id, operator, value: coerceFilterValue(operator, "") };
};

/**
 * Whether a condition is ready to send: valueless operators always are; lists need one value;
 * `isBetween` needs both bounds; relative dates need `"<n> <unit>"`; the rest need a value.
 */
export const getIsCompleteCondition = ({ operator, value }: FilterCondition): boolean => {
  if (isValuelessOperator(operator)) {
    return true;
  }
  if (isListOperator(operator)) {
    return Array.isArray(value) && value.some((item) => item !== "");
  }
  if (operator === "isBetween") {
    return Array.isArray(value) && value.length === 2 && value.every((item) => item !== "");
  }
  if (Array.isArray(value)) {
    return false;
  }
  if (operator === "isRelativeToToday") {
    return parseRelativeDate(value) !== null;
  }
  return value !== "";
};

/** The group minus conditions still being filled in — what to send to the server. */
export const getActiveFilterGroup = (group: FilterGroup): FilterGroup => ({
  conditions: group.conditions.filter(getIsCompleteCondition),
  join: group.join,
});
