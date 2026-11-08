import { findRef } from "@repo/contract/crm/attribute-ref";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { AggregateMeasure, AggregateValue } from "@repo/contract/record/aggregate-schema";
import type { FormatValue } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

/** What shows where a group has no value (a sum of nothing). */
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
