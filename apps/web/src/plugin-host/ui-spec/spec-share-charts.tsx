"use client";

import type { SpecRows } from "@repo/contract/plugin/spec-rows";
import { numberAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { colorAt, percentOf, shadeOf, shareOf } from "@repo/ui/lib/chart-kit";
import { useMemo } from "react";

import { DonutChart, FlowChart, TreemapChart } from "#/components/charts/lazy-charts.tsx";
import { NO_VALUE } from "#/components/charts/measure-text.ts";

import { formatsOf } from "./spec-format.ts";
import { cellColorOf, chartWithRows } from "./spec-rows-frame.tsx";
import { useChartHeight } from "./spec-split.tsx";

const partsOf = (rows: SpecRows, category: string, value: string) =>
  rows.rows.map((row) => ({
    color: cellColorOf(rows, category, row[category] ?? null),
    label: textAt(row, category) || NO_VALUE,
    value: numberAt(row, value) ?? 0,
  }));

const Donut = ({ node, rows }: { node: UiNodeOf<"donut">; rows: SpecRows }) => {
  const parts = useMemo(() => partsOf(rows, node.category, node.value), [node, rows]);

  return (
    <DonutChart
      ariaLabel={node.total ?? node.value}
      format={formatsOf(node.format, node.currency).format}
      parts={parts}
      total={node.total}
    />
  );
};

export const SpecDonut = chartWithRows(Donut, "h-40");

export const SpecSegmentedBar = chartWithRows<UiNodeOf<"segmentedBar">>(({ node, rows }) => {
  const { format } = formatsOf(node.format, node.currency);

  const parts = rows.rows
    .map((row, index) => ({
      color:
        cellColorOf(rows, node.category, row[node.category] ?? null, node.colors) ?? colorAt(index),
      label: textAt(row, node.category) || NO_VALUE,
      value: Math.max(0, numberAt(row, node.value) ?? 0),
    }))
    .filter((part) => part.value > 0);

  const total = parts.reduce((sum, part) => sum + part.value, 0);

  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded-full">
        {parts.map((part) => (
          <span
            key={part.label}
            className="h-full first:rounded-l-full last:rounded-r-full"
            style={{ background: part.color, flexGrow: part.value }}
            title={`${part.label}: ${format(part.value)}`}
          />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {parts.map((part) => (
          <li key={part.label} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-full shrink-0"
              style={{ background: part.color }}
            />
            <span>{part.label}</span>
            <span className="text-muted-foreground tabular-nums">
              {format(part.value)} · {percentOf(part.value, total)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}, "h-12");

const Treemap = ({ node, rows }: { node: UiNodeOf<"treemap">; rows: SpecRows }) => {
  const height = useChartHeight();

  const tiles = useMemo(
    () =>
      rows.rows.map((row) => ({
        color: cellColorOf(rows, node.category, row[node.category] ?? null),
        group: node.group === undefined ? undefined : textAt(row, node.group) || NO_VALUE,
        label: textAt(row, node.category) || NO_VALUE,
        value: Math.max(0, numberAt(row, node.value) ?? 0),
      })),
    [node, rows],
  );

  return (
    <TreemapChart
      ariaLabel={node.value}
      format={formatsOf(node.format, node.currency).format}
      height={height}
      tiles={tiles}
    />
  );
};

export const SpecTreemap = chartWithRows(Treemap);

export const SpecFunnel = chartWithRows<UiNodeOf<"funnel">>(({ node, rows }) => {
  const { format } = formatsOf(node.format, node.currency);

  const stages = rows.rows.map((row) => ({
    label: textAt(row, node.stage) || NO_VALUE,
    value: Math.max(0, numberAt(row, node.value) ?? 0),
  }));

  const top = stages[0]?.value ?? 0;

  return (
    <ol className="flex flex-col gap-1.5">
      {stages.map((stage, index) => {
        const before = stages[index - 1];

        return (
          <li
            key={`${stage.label}-${index}`}
            className="grid grid-cols-[minmax(5rem,9rem)_1fr_auto] items-center gap-3 text-sm"
          >
            <span className="truncate">{stage.label}</span>
            <span className="flex h-7 justify-center rounded-sm bg-muted/60">
              <span
                className="h-full rounded-sm"
                style={{
                  background: shadeOf(1 - index / Math.max(stages.length, 2)),
                  width: `${Math.max(shareOf(stage.value, top) * 100, 1.5)}%`,
                }}
              />
            </span>
            <span className="flex flex-col items-end text-xs tabular-nums">
              <span className="text-sm">{format(stage.value)}</span>
              {before === undefined ? null : (
                <span className="text-muted-foreground" title="Kept from the step before">
                  {percentOf(stage.value, before.value)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}, "h-40");

const Flow = ({ node, rows }: { node: UiNodeOf<"flow">; rows: SpecRows }) => {
  const height = useChartHeight();

  const flows = useMemo(
    () =>
      rows.rows.map((row) => ({
        source: textAt(row, node.source) || NO_VALUE,
        target: textAt(row, node.target) || NO_VALUE,
        value: Math.max(0, numberAt(row, node.value) ?? 0),
      })),
    [node, rows],
  );

  return (
    <FlowChart
      ariaLabel={node.value}
      flows={flows}
      format={formatsOf(node.format, node.currency).format}
      height={height}
    />
  );
};

export const SpecFlow = chartWithRows(Flow);
