import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import { OPERATORS_BY_VARIANT } from "@repo/contract/crm/filter-schema";
import type {
  FilterCondition,
  FilterGroup,
  FilterOperator,
} from "@repo/contract/crm/filter-schema";

import type { CellSelectOption, SvgIcon } from "./data-grid-types";

/**
 * Helpers for the contract's filter AST (`FilterGroup` / `FilterCondition`), shared by the
 * filter menu and by callers that turn menu state into a query.
 */

/** A field the filter and sort menus can target: one attribute of the current object. */
export interface FilterField {
  icon?: SvgIcon;
  /** The attribute id; becomes `FilterCondition.attributeId` / `SortItem.attributeId`. */
  id: string;
  label: string;
  /** Options for `select` / `multiSelect` fields. */
  options?: CellSelectOption[];
  variant: FilterVariant;
}

export const RELATIVE_DATE_UNITS = ["days", "weeks", "months"] as const;
export type RelativeDateUnit = (typeof RELATIVE_DATE_UNITS)[number];

const RELATIVE_DATE_PATTERN = /^(?<amount>-?\d+) (?<unit>days|weeks|months)$/u;

const getIsRelativeDateUnit = (unit: string): unit is RelativeDateUnit =>
  RELATIVE_DATE_UNITS.some((candidate) => candidate === unit);

/** Parses `"-7 days"` / `"2 weeks"`; `null` for anything else. */
export const parseRelativeDateValue = (
  value: string,
): { amount: number; unit: RelativeDateUnit } | null => {
  const groups = RELATIVE_DATE_PATTERN.exec(value)?.groups;
  const unit = groups?.unit ?? "";
  if (!groups || !getIsRelativeDateUnit(unit)) {
    return null;
  }
  return { amount: Number(groups.amount), unit };
};

export const formatRelativeDateValue = (amount: number, unit: RelativeDateUnit): string =>
  `${Math.trunc(amount)} ${unit}`;

export const getFilterOperators = (variant: FilterVariant): readonly FilterOperator[] =>
  OPERATORS_BY_VARIANT[variant];

/** `isEmpty` / `isNotEmpty` take no value. */
export const getIsValuelessOperator = (operator: FilterOperator): boolean =>
  operator === "isEmpty" || operator === "isNotEmpty";

/** `inArray` / `notInArray` take a list of values. */
export const getIsListOperator = (operator: FilterOperator): boolean =>
  operator === "inArray" || operator === "notInArray";

/** Reshapes a value for a new operator, keeping what still makes sense. */
export const coerceFilterValue = (
  operator: FilterOperator,
  value: FilterCondition["value"],
): FilterCondition["value"] => {
  if (getIsValuelessOperator(operator)) {
    return "";
  }
  const values = Array.isArray(value) ? value : [value];
  if (getIsListOperator(operator)) {
    return values.filter((item) => item !== "");
  }
  if (operator === "isBetween") {
    return [values[0] ?? "", values[1] ?? ""];
  }
  if (operator === "isRelativeToToday") {
    return values.find((item) => parseRelativeDateValue(item) !== null) ?? "";
  }
  return values.find((item) => item !== "" && parseRelativeDateValue(item) === null) ?? "";
};

/** A fresh condition for a field: its first operator and an empty value. */
export const getDefaultFilterCondition = (field: FilterField): FilterCondition => {
  const [operator = "isEmpty"] = getFilterOperators(field.variant);
  return { attributeId: field.id, operator, value: coerceFilterValue(operator, "") };
};

/**
 * Whether a condition is ready to send: valueless operators always are; lists need one value;
 * `isBetween` needs both bounds; relative dates need `"<n> <unit>"`; the rest need a value.
 */
export const getIsCompleteCondition = ({ operator, value }: FilterCondition): boolean => {
  if (getIsValuelessOperator(operator)) {
    return true;
  }
  if (getIsListOperator(operator)) {
    return Array.isArray(value) && value.some((item) => item !== "");
  }
  if (operator === "isBetween") {
    return Array.isArray(value) && value.length === 2 && value.every((item) => item !== "");
  }
  if (Array.isArray(value)) {
    return false;
  }
  if (operator === "isRelativeToToday") {
    return parseRelativeDateValue(value) !== null;
  }
  return value !== "";
};

/** The group minus conditions still being filled in — what to send to the server. */
export const getActiveFilterGroup = (group: FilterGroup): FilterGroup => ({
  conditions: group.conditions.filter(getIsCompleteCondition),
  join: group.join,
});
