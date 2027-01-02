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
import { CartesianChart } from "#/components/charts/lazy-charts.tsx";

import type { Scalar } from "./shown-value.tsx";
import { numberOf, textOf, useShown } from "./shown-value.tsx";
import { changeOf, formatsOf } from "./spec-format.ts";
import { valuesOf } from "./spec-rows-frame.tsx";
import { useSplitPart } from "./spec-split.tsx";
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
      format={format}
      formatTick={formatTick}
      height={36}
      kind="area"
      series={series}
      size="compact"
    />
  );
};

const KPI_LOOKS = {
  card: {
    figure: "text-2xl font-semibold",
    frame: "gap-1.5 raised p-3",
    label: "truncate text-xs",
  },
  headline: {
    figure: "text-5xl font-medium tracking-tight",
    frame: "gap-1",
    label: "order-1 text-sm",
  },
  plain: {
    figure: "text-xl font-medium tracking-tight",
    frame: "gap-0.5",
    label: "order-1 text-sm",
  },
} as const;

const KpiBody = ({ item, look }: { item: KpiFields; look: keyof typeof KPI_LOOKS }) => {
  const { figure, frame, label } = KPI_LOOKS[look];
  const read = useShownChange(item.value, item.previous);
  const { format } = formatsOf(item.format, item.currency);

  return (
    <div className={cn("flex min-w-0 flex-col", frame)}>
      <span className={cn("text-muted-foreground", label)}>{item.label}</span>
      {read.kind === "ready" ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={cn("tabular-nums", figure)}>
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
        <ReadFallback read={read} loading={<Skeleton className="h-7 w-24 max-w-full" />} />
      )}
      {item.trend === undefined ? null : (
        <div className="order-2">
          <Trend trend={item.trend} />
        </div>
      )}
    </div>
  );
};

export const SpecKpi = ({ node }: { node: UiNodeOf<"kpi"> }) => (
  <KpiBody item={node} look={useSplitPart() === "aside" ? "headline" : "card"} />
);

export const SpecKpis = ({ node }: { node: UiNodeOf<"kpis"> }) =>
  useSplitPart() === "aside" ? (
    <div className="grid grid-cols-2 gap-x-4 gap-y-5">
      {node.items.map((item, index) => (
        <div key={index} className={cn(index === 0 && "col-span-2")}>
          <KpiBody item={item} look={index === 0 ? "headline" : "plain"} />
        </div>
      ))}
    </div>
  ) : (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3">
      {node.items.map((item, index) => (
        <KpiBody key={index} item={item} look="card" />
      ))}
    </div>
  );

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
