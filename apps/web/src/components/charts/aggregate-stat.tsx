import type { FormatValue } from "@repo/contract/record/aggregate-series";

import { measureText, NO_VALUE } from "./measure-text";
import type { AggregateAnswer } from "./use-aggregate";

/** Measure `index` of the first group (the only one, without groupings), as a stat shows it. */
export const measureShown = (answer: AggregateAnswer, format: FormatValue, index = 0): string => {
  const measure = answer.input.measures[index];
  const value = answer.result.groups[0]?.values[index] ?? null;
  return measure === undefined ? NO_VALUE : measureText(measure, answer.attributes, value, format);
};
