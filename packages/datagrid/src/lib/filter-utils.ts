import type { FilterVariant } from "@repo/contract/field/field-schema";
import type {
  FilterCondition,
  FilterOperator,
  RelativeDateUnit,
} from "@repo/contract/filter/filter-schema";
import {
  FILTER_OPERATOR_LABELS,
  filterValueSchema,
  formatRelativeDate,
  isListOperator,
  isValuelessOperator,
  JSON_PATH_OPERATOR_LABELS,
  JSON_PATH_OPERATORS,
  OPERATORS_BY_VARIANT,
  parseRelativeDate,
} from "@repo/contract/filter/filter-schema";

import type { CellSelectOption, CellValue, SvgIcon } from "./data-grid-types.ts";
import { formatDateToString, parseLocalDate } from "./data-grid-values.ts";

/** A field the filter menu can target: one of the object's, or one of a record it points to. */
export interface FilterField {
  icon?: SvgIcon;
  /** The field id; becomes `FilterCondition.field`. */
  id: string;
  label: string;
  /** What a condition on it takes; default: its variant's. */
  operators?: readonly FilterOperator[];
  /** Options for `select` / `multiSelect` fields. */
  options?: CellSelectOption[];
  /** A field of the record the reference `id` points to; becomes `FilterCondition.related`. */
  related?: string;
  /** A json field: a condition may name a path into it. */
  takesPath?: boolean;
  variant: FilterVariant;
}

const keyOf = (field: string, related: string | undefined) =>
  related === undefined ? field : `${field}>${related}`;

/** Tells a reference's related fields from it and from each other. */
export const getFilterFieldKey = (field: FilterField) => keyOf(field.id, field.related);

export const getConditionFieldKey = (condition: FilterCondition) =>
  keyOf(condition.field, condition.related);

/** Its own on the field itself, its text's on a path. */
export const getFilterOperators = (field: FilterField, condition: Pick<FilterCondition, "path">) =>
  condition.path === undefined
    ? (field.operators ?? OPERATORS_BY_VARIANT[field.variant])
    : JSON_PATH_OPERATORS;

export const getOperatorLabel = (
  operator: FilterOperator,
  condition: Pick<FilterCondition, "path">,
) =>
  (condition.path === undefined ? undefined : JSON_PATH_OPERATOR_LABELS[operator]) ??
  FILTER_OPERATOR_LABELS[operator];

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

const conditionOn = (field: FilterField) =>
  field.related === undefined ? { field: field.id } : { field: field.id, related: field.related };

/** A fresh condition for a field: its first operator and an empty value. */
export const getDefaultFilterCondition = (field: FilterField) => {
  const [operator = "isEmpty"] = getFilterOperators(field, {});

  return {
    ...conditionOn(field),
    operator,
    value: coerceFilterValue(operator, ""),
  } satisfies FilterCondition;
};

const filterPathOf = (text: string) =>
  text.trim() === "" ? undefined : text.split(".").filter((key) => key !== "");

const samePath = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : a.length === b.length && a.every((key, index) => key === b[index]);

/**
 * What a path input shows: the person's own text while it still reads as `path` (`address.` mid
 * typing), else `path` as written elsewhere.
 */
export const filterPathText = (path: readonly string[] | undefined, draft: string) =>
  samePath(filterPathOf(draft), path) ? draft : (path?.join(".") ?? "");

/**
 * The path typed as `address.city`, blank for the field itself. The operator stays where the
 * field still takes it on its new subject.
 */
export const withFilterPath = (field: FilterField, condition: FilterCondition, text: string) => {
  const { path: _previous, ...rest } = condition;
  const path = filterPathOf(text);
  const operators = getFilterOperators(field, { path });

  const operator = operators.includes(condition.operator)
    ? condition.operator
    : (operators[0] ?? "isNotEmpty");

  const next: FilterCondition = {
    ...rest,
    operator,
    value: coerceFilterValue(operator, condition.value),
  };

  if (path !== undefined) {
    next.path = path;
  }

  return next;
};

/** An `isRelativeToToday` value from the amount typed and its unit; blank while it isn't a number. */
export const relativeDateValueOf = (amountText: string, unit: RelativeDateUnit) => {
  const amount = amountText.trim() === "" ? Number.NaN : Math.trunc(Number(amountText));

  return Number.isFinite(amount) ? formatRelativeDate(amount, unit) : "";
};

/**
 * What a relative date's amount input shows: the person's own text while it sends `value`
 * (`7.5`, or `12345`, which `value` can't parse back), else the amount `value` holds.
 */
export const relativeDateAmountText = (value: string, draft: string, unit: RelativeDateUnit) => {
  if (relativeDateValueOf(draft, unit) === value) {
    return draft;
  }

  const parsed = parseRelativeDate(value);

  return parsed ? String(parsed.amount) : "";
};

const isEmptyValue = (value: CellValue) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0);

const takes = (field: FilterField, operator: FilterOperator) =>
  getFilterOperators(field, {}).includes(operator);

const filterTextOf = (field: FilterField, text: string) => {
  if (field.variant !== "date") {
    return text;
  }

  const day = parseLocalDate(text);

  return day ? formatDateToString(day) : null;
};

/**
 * "Filter by this value" (or, with `exclude`, "Exclude this value"): the condition that keeps, or
 * leaves out, the records holding the value a cell shows. A timestamp's is its day as the viewer
 * reads it, a list's any of its items. Null when the field can't be filtered by it.
 */
export const getValueFilterCondition = (field: FilterField, value: CellValue, exclude: boolean) => {
  if (isEmptyValue(value)) {
    const operator: FilterOperator = exclude ? "isNotEmpty" : "isEmpty";

    return takes(field, operator) ? { ...conditionOn(field), operator, value: "" } : null;
  }

  const parsed = filterValueSchema.safeParse(value);

  if (!parsed.success) {
    return null;
  }

  if (Array.isArray(parsed.data)) {
    const operator: FilterOperator = exclude ? "notInArray" : "inArray";

    return takes(field, operator) ? { ...conditionOn(field), operator, value: parsed.data } : null;
  }

  const text = filterTextOf(field, parsed.data);
  const operator: FilterOperator = exclude ? "ne" : "eq";

  return text !== null && takes(field, operator)
    ? ({ ...conditionOn(field), operator, value: text } satisfies FilterCondition)
    : null;
};
