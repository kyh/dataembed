"use client";

import type { FormatValue } from "@repo/contract/record/aggregate-series";
import type { AggregateStatProps } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";

import { measureText, NO_VALUE } from "./measure-text";
import { StatCard } from "./stat-card";
import type { AggregateAnswer } from "./use-aggregate";
import { useAggregate } from "./use-aggregate";

/** Measure `index` of the first group (the only one, without groupings), as a stat shows it. */
export const measureShown = (answer: AggregateAnswer, format: FormatValue, index = 0): string => {
  const measure = answer.input.measures[index];
  const value = answer.result.groups[0]?.values[index] ?? null;
  return measure === undefined ? NO_VALUE : measureText(measure, answer.attributes, value, format);
};

/** The host's `AggregateStat`: reads the aggregate as the viewer and shows its first measure. */
export const AggregateStat = ({ className, input, label }: AggregateStatProps) => {
  const aggregate = useAggregate(input);
  const { format } = useHost().fields;
  return (
    <StatCard
      className={className}
      label={label}
      show={(answer) => measureShown(answer, format)}
      state={aggregate}
    />
  );
};
