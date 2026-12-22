"use client";

import { textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import type { DataRef, ValueFormat } from "@repo/contract/plugin/ui-spec-refs";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";
import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from "lucide-react";
import { useMemo } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { CartesianChart } from "#/components/charts/dashboard-charts.tsx";

import type { Scalar } from "./shown-value.tsx";
import { numberOf, textOf, useShown } from "./shown-value.tsx";
import { changeOf, formatsOf } from "./spec-format.ts";
import { valuesOf } from "./spec-rows-frame.tsx";
import { useBoundRows } from "./use-bound-rows.ts";

const TONES = {
  bad: "text-destructive",
  flat: "text-muted-foreground",
  good: "text-emerald-700 dark:text-emerald-400",
} as const;

const ARROWS = { down: ArrowDownRightIcon, flat: MinusIcon, up: ArrowUpRightIcon } as const;

const ChangeBadge = ({
  format,
  goodWhen,
  previous,
  value,
}: {
  format: ValueFormat | undefined;
  goodWhen: "down" | "up" | undefined;
  previous: number | null;
  value: number;
}) => {
  const change = changeOf(value, previous, format, goodWhen);

  if (change === null || previous === null) {
    return null;
  }

  const Arrow = ARROWS[change.direction];
  const before = formatsOf(format, undefined).format(previous);

  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
        TONES[change.tone],
      )}
      title={`Before: ${before}`}
    >
      <Arrow aria-hidden="true" className="size-3.5" />
      {change.text}
      <span className="sr-only"> from {before} the period before</span>
    </span>
  );
};

type KpiFields = Omit<UiNodeOf<"kpi">, "type">;

const Trend = ({ trend }: { trend: NonNullable<KpiFields["trend"]> }) => {
  const read = useBoundRows(trend.data);

  if (read.kind !== "ready" || read.data === null || read.data.rows.length < 2) {
    return null;
  }

  return (
    <TrendLine
      categories={read.data.rows.map((row) => textAt(row, trend.x))}
      values={valuesOf(read.data, trend.y)}
    />
  );
};

const TrendLine = ({
  categories,
  values,
}: {
  categories: readonly string[];
  values: readonly (number | null)[];
}) => {
  const series = useMemo(() => [{ label: "Trend", values }], [values]);
  const { format, formatTick } = formatsOf("number", undefined);

  return (
    <CartesianChart
      ariaLabel="Trend"
      categories={categories}
      compact
      format={format}
      formatTick={formatTick}
      height={36}
      kind="area"
      series={series}
    />
  );
};

const KpiBody = ({ item }: { item: KpiFields }) => {
  const read = useShownChange(item.value, item.previous);
  const { format } = formatsOf(item.format, item.currency);

  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-card border bg-fill-hover p-3">
      <span className="truncate text-xs text-muted-foreground">{item.label}</span>
      {read.kind === "ready" ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-2xl font-semibold tabular-nums">
            {numberOf(read.data.shown) === null
              ? textOf(read.data.shown)
              : format(numberOf(read.data.shown) ?? 0)}
          </span>
          {numberOf(read.data.shown) === null ? null : (
            <ChangeBadge
              format={item.format}
              goodWhen={item.goodWhen}
              previous={read.data.before}
              value={numberOf(read.data.shown) ?? 0}
            />
          )}
        </div>
      ) : (
        <ReadFallback read={read} loading={<Skeleton className="h-7 w-24" />} />
      )}
      {item.trend === undefined ? null : <Trend trend={item.trend} />}
    </div>
  );
};

export const SpecKpi = ({ node }: { node: UiNodeOf<"kpi"> }) => <KpiBody item={node} />;

const KPI_COLUMNS = {
  1: "sm:grid-cols-1",
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-3 lg:grid-cols-6",
} as const;

export const SpecKpis = ({ node }: { node: UiNodeOf<"kpis"> }) => {
  const count = Math.min(Math.max(node.items.length, 1), 6);

  const columns =
    count === 1 || count === 2 || count === 3 || count === 4 || count === 5
      ? KPI_COLUMNS[count]
      : KPI_COLUMNS[6];

  return (
    <div className={cn("grid grid-cols-2 gap-3", columns)}>
      {node.items.map((item, index) => (
        <KpiBody key={index} item={item} />
      ))}
    </div>
  );
};

const KeyValue = ({ item }: { item: UiNodeOf<"keyValues">["items"][number] }) => {
  const shown = useShown(item.value);
  const { format } = formatsOf(item.format, item.currency);
  const number = shown.kind === "ready" ? numberOf(shown.data) : null;
  const text = shown.kind === "ready" ? textOf(shown.data) : "";
  const written = item.format !== undefined && number !== null ? format(number) : text;

  return (
    <div className="contents">
      <dt className="truncate text-muted-foreground">{item.label}</dt>
      <dd className="min-w-0 break-words tabular-nums">
        {shown.kind === "ready" ? (
          written
        ) : (
          <ReadFallback read={shown} loading={<Skeleton className="h-4 w-20" />} />
        )}
      </dd>
    </div>
  );
};

export const SpecKeyValues = ({ node }: { node: UiNodeOf<"keyValues"> }) => (
  <dl className="grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
    {node.items.map((item, index) => (
      <KeyValue key={index} item={item} />
    ))}
  </dl>
);

const useShownChange = (value: number | DataRef, previous: number | DataRef | undefined) => {
  const shown = useShown(value);
  const before = useShown(previous ?? Number.NaN);

  return joinReads(shown, before, (now, then) => ({
    data: { before: previous === undefined ? null : numberOf(then), shown: now },
    kind: "ready",
  })) satisfies ReadState<{ before: number | null; shown: Scalar | undefined }>;
};
