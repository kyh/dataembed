"use client";

import type { ReactNode } from "react";

import type { FormatValue } from "@repo/contract/record/aggregate-series";
import type { AggregateStatProps } from "@repo/plugin-sdk/app";
import { useHost } from "@repo/plugin-sdk/app";

import { measureText, NO_VALUE } from "./measure-text";
import { StatCard } from "./stat-card";
import type { Aggregate } from "./use-aggregate";
import { useAggregate } from "./use-aggregate";

/**
 * What a stat shows of an aggregate: the first group's value (the only one, without groupings) of
 * measure `index`, why it can't, or null while it reads.
 */
export const statValue = (aggregate: Aggregate, format: FormatValue, index = 0): ReactNode => {
  switch (aggregate.status) {
    case "pending": {
      return null;
    }
    case "unavailable": {
      return <span className="text-sm font-normal text-muted-foreground">{aggregate.reason}</span>;
    }
    case "ready": {
      const measure = aggregate.input.measures[index];
      const value = aggregate.result.groups[0]?.values[index] ?? null;
      return measure === undefined
        ? NO_VALUE
        : measureText(measure, aggregate.attributes, value, format);
    }
    default: {
      return aggregate satisfies never;
    }
  }
};

/** The host's `AggregateStat`: reads the aggregate as the viewer and shows its first measure. */
export const AggregateStat = ({ className, input, label }: AggregateStatProps) => {
  const aggregate = useAggregate(input);
  const { format } = useHost().fields;
  return <StatCard className={className} label={label} value={statValue(aggregate, format)} />;
};
