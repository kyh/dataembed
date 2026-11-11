import { findRef } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { AggregateMeasure, AggregateValue } from "@repo/contract/record/aggregate-schema";
import type { FormatValue } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { AggregateAnswer } from "./use-aggregate";

/** What shows where there is no value: a sum of nothing, or a list a spec node can't lay out. */
export const NO_VALUE = "—";

/** An average to two places: its field's format would show every digit the division left. */
const rounded = (value: AggregateValue) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : value;
};

/**
 * A measure's value as text: a count as a whole number, anything else as its field shows a value
 * (`format`, the host's: money in its currency, a date as a date).
 */
export const measureText = (
  measure: AggregateMeasure,
  attributes: readonly Attribute[],
  value: AggregateValue,
  format: FormatValue,
): string => {
  if (value === null) {
    return NO_VALUE;
  }
  if (measure.fn === "count") {
    return formatNumberCellValue(Number(value));
  }
  const attribute = findRef(attributes, measure.attributeId);
  const shown = measure.fn === "avg" ? rounded(value) : value;
  return (attribute ? format(attribute, shown) : "") || String(shown);
};

/** Measure `index` of the first group (the only one, without groupings), as a stat shows it. */
export const measureShown = (answer: AggregateAnswer, format: FormatValue, index = 0): string => {
  const measure = answer.input.measures[index];
  const value = answer.result.groups[0]?.values[index] ?? null;
  return measure === undefined ? NO_VALUE : measureText(measure, answer.attributes, value, format);
};
