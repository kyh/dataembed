import { findRef } from "@repo/contract/field/field-ref";
import type { Field } from "@repo/contract/field/field-schema";
import type { AggregateMeasure, AggregateValue } from "@repo/contract/record/aggregate-schema";
import type { FormatValue } from "@repo/contract/record/aggregate-series";
import { formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";

import type { AggregateAnswer } from "./use-aggregate.ts";

/** What shows where there is no value: an average of nothing, or a list a spec node can't lay out. */
export const NO_VALUE = "—";

const rounded = (value: AggregateValue) => {
  const number = Number(value);

  return Number.isFinite(number) ? Math.round(number * 100) / 100 : value;
};

/**
 * A measure's value as text: a count as a whole number, anything else as its field shows a value
 * (`format`, the host's: money in its currency, a date as a date). A sum of nothing is 0; an
 * average, a min or a max of nothing has no value.
 */
export const measureText = (
  measure: AggregateMeasure,
  fields: readonly Field[],
  value: AggregateValue,
  format: FormatValue,
) => {
  const given = value === null && measure.fn === "sum" ? 0 : value;

  if (given === null) {
    return NO_VALUE;
  }

  if (measure.fn === "count") {
    return formatNumberCellValue(Number(given));
  }

  const field = findRef(fields, measure.field);
  const shown = measure.fn === "avg" ? rounded(given) : given;

  return (field ? format(field, shown) : "") || String(shown);
};

/** Measure `index` of the first group (the only one, without groupings), as a stat shows it. */
export const measureShown = (answer: AggregateAnswer, format: FormatValue, index = 0) => {
  const measure = answer.input.measures[index];
  const value = answer.result.groups[0]?.values[index] ?? null;

  return measure === undefined ? NO_VALUE : measureText(measure, answer.fields, value, format);
};
