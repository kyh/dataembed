"use client";

import type { SelectOptionColor } from "@repo/contract/field/field-schema";
import type { RowCell, SpecRows } from "@repo/contract/plugin/spec-rows";
import { numberAt, optionAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import type { DataRef, SeriesRef, ValueFormat } from "@repo/contract/plugin/ui-spec-refs";
import { isNumber, isText } from "@repo/contract/value/value-schema";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { joinReads } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { CHART_PALETTE, colorAt, percentOf, shadeOf, shareOf } from "@repo/ui/lib/chart-kit";
import { cn } from "cn";
import { ArrowDownRightIcon, ArrowUpRightIcon, MinusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Suspense, useMemo } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import {
  BoxChart,
  CartesianChart,
  ChoroplethChart,
  DonutChart,
  FlowChart,
  HeatmapChart,
  HistogramChart,
  PointMapChart,
  RangeChart,
  ScatterChart,
  TimelineChart,
  TreemapChart,
  WaterfallChart,
} from "#/components/charts/dashboard-charts.tsx";
import { NO_VALUE } from "#/components/charts/measure-text.ts";
import { OPTION_FILLS } from "#/components/charts/option-fills.ts";

import type { Scalar } from "./shown-value.tsx";
import { numberOf, textOf, useShown } from "./shown-value.tsx";
import { changeOf, formatsOf } from "./spec-format.ts";
import { useBoundRows } from "./use-bound-rows.ts";

const labelOf = (series: SeriesRef) => series.label ?? series.column;

const Notice = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

const RowsFrame = ({
  children,
  empty,
  height = "h-60",
  limit,
  read,
}: {
  children: (rows: SpecRows) => ReactNode;
  empty: string | undefined;
  height?: string;
  limit?: number;
  read: ReadState<SpecRows | null>;
}) => {
  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className={cn("w-full", height)} />} />;
  }

  if (read.data === null || read.data.rows.length === 0) {
    return <Notice>{empty ?? "Nothing to show yet"}</Notice>;
  }

  const rows =
    limit === undefined ? read.data : { ...read.data, rows: read.data.rows.slice(0, limit) };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {children(rows)}
      {read.data.truncated ? (
        <p className="text-xs text-muted-foreground">More rows match than this shows.</p>
      ) : null}
    </div>
  );
};

const optionFill = (color: SelectOptionColor | undefined) =>
  color === undefined ? undefined : OPTION_FILLS[color];

const cellColorOf = (
  rows: SpecRows,
  column: string,
  cell: RowCell,
  own?: Readonly<Record<string, SelectOptionColor>>,
) => {
  const option = optionAt(rows, column, cell);

  const named =
    own?.[textAt({ cell }, "cell")] ?? (option === undefined ? undefined : own?.[option.value]);

  return optionFill(named ?? option?.color);
};

const valuesOf = (rows: SpecRows, column: string) => rows.rows.map((row) => numberAt(row, column));

const TONES = {
  bad: "text-destructive",
  flat: "text-muted-foreground",
  good: "text-emerald-700 dark:text-emerald-400",
} as const;

const ARROWS = { down: ArrowDownRightIcon, flat: MinusIcon, up: ArrowUpRightIcon } as const;

/** A number's change from the period before, colored by whether it went the good way. */
export const ChangeBadge = ({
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

const BarCell = ({ max, text, value }: { max: number; text: string; value: number }) => (
  <span className="flex items-center justify-end gap-2">
    <span className="tabular-nums">{text}</span>
    <span className="h-1.5 w-16 shrink-0 rounded-full bg-muted">
      <span
        className="block h-full rounded-full"
        style={{ background: CHART_PALETTE[0], width: `${shareOf(value, max) * 100}%` }}
      />
    </span>
  </span>
);

export const SpecTable = ({ node }: { node: UiNodeOf<"table"> }) => (
  <RowsFrame empty={node.empty} height="h-32" limit={node.limit} read={useBoundRows(node.data)}>
    {(rows) => (
      <div className="overflow-x-auto rounded-card border bg-fill-hover">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              {node.columns.map((column, index) => (
                <th
                  key={column.column}
                  className={cn(
                    "px-3 py-2 font-medium",
                    index > 0 && column.show !== "tag" && column.format !== undefined
                      ? "text-right"
                      : "text-left",
                  )}
                >
                  {column.label ?? column.column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.rows.map((row, at) => (
              <tr key={at} className="border-t">
                {node.columns.map((column) => {
                  const number = numberAt(row, column.column);
                  const { format } = formatsOf(column.format, column.currency);

                  const text =
                    number === null ||
                    (column.format === undefined && !isNumber(row[column.column] ?? null))
                      ? textAt(row, column.column) || NO_VALUE
                      : format(number);

                  if (column.show === "tag") {
                    const option = optionAt(rows, column.column, row[column.column] ?? null);

                    return (
                      <td key={column.column} className="px-3 py-2">
                        {text === NO_VALUE ? (
                          text
                        ) : (
                          <SelectOptionBadge color={option?.color ?? "gray"}>
                            {text}
                          </SelectOptionBadge>
                        )}
                      </td>
                    );
                  }

                  return (
                    <td
                      key={column.column}
                      className={cn("px-3 py-2", number !== null && "text-right tabular-nums")}
                    >
                      {column.show === "bar" && number !== null ? (
                        <BarCell
                          max={Math.max(
                            0,
                            ...valuesOf(rows, column.column).map((value) => value ?? 0),
                          )}
                          text={text}
                          value={number}
                        />
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
  </RowsFrame>
);

const TimeSeriesChart = ({
  node,
  previous,
  rows,
}: {
  node: UiNodeOf<"timeSeries">;
  previous: SpecRows | null;
  rows: SpecRows;
}) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const table = useMemo(() => {
    const categories = rows.rows.map((row) => textAt(row, node.x));
    const forecastAt = node.forecastFrom === undefined ? -1 : categories.indexOf(node.forecastFrom);
    const [first] = node.series;

    return {
      categories,
      forecastFrom: forecastAt === -1 ? undefined : forecastAt,
      previous:
        previous === null || node.previous === undefined || first === undefined
          ? undefined
          : {
              label: `${labelOf(first)}, period before`,
              values: categories.map((_, at) => {
                const row = previous.rows[at];

                return row === undefined || node.previous === undefined
                  ? null
                  : numberAt(row, node.previous.column);
              }),
            },
      series: node.series.map((entry) => ({
        label: labelOf(entry),
        values: valuesOf(rows, entry.column),
      })),
    };
  }, [node, previous, rows]);

  return (
    <CartesianChart
      ariaLabel={node.series.map(labelOf).join(", ")}
      categories={table.categories}
      forecastFrom={table.forecastFrom}
      format={format}
      formatTick={formatTick}
      kind={node.kind ?? "line"}
      previous={table.previous}
      references={node.references}
      series={table.series}
      stacked={node.stacked}
    />
  );
};

const NO_ROWS: ReadState<SpecRows | null> = { data: null, kind: "ready" };

export const SpecTimeSeries = ({ node }: { node: UiNodeOf<"timeSeries"> }) => {
  const read = useBoundRows(node.data);
  const before = useBoundRows(node.previous?.data ?? node.data);
  const previous = node.previous === undefined ? NO_ROWS : before;

  return (
    <RowsFrame empty={node.empty} read={read}>
      {(rows) => (
        <TimeSeriesChart
          node={node}
          previous={previous.kind === "ready" ? previous.data : null}
          rows={rows}
        />
      )}
    </RowsFrame>
  );
};

const SmallMultiples = ({ node, rows }: { node: UiNodeOf<"smallMultiples">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const panels = useMemo(() => {
    const categories = [...new Set(rows.rows.map((row) => textAt(row, node.x)))];
    const groups = [...new Set(rows.rows.map((row) => textAt(row, node.by)))];

    return {
      categories,
      max: Math.max(0, ...valuesOf(rows, node.y).map((value) => value ?? 0)),
      panels: groups.map((group, index) => ({
        group,
        series: [
          {
            color: colorAt(index),
            label: group,
            values: categories.map((category) => {
              const row = rows.rows.find(
                (candidate) =>
                  textAt(candidate, node.by) === group && textAt(candidate, node.x) === category,
              );

              return row === undefined ? null : numberAt(row, node.y);
            }),
          },
        ],
      })),
    };
  }, [node, rows]);

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
      {panels.panels.map((panel) => (
        <div key={panel.group} className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-xs font-medium">{panel.group}</span>
          <CartesianChart
            ariaLabel={panel.group}
            categories={panels.categories}
            format={format}
            formatTick={formatTick}
            height={120}
            kind={node.kind ?? "area"}
            max={panels.max}
            series={panel.series}
          />
        </div>
      ))}
    </div>
  );
};

export const SpecSmallMultiples = ({ node }: { node: UiNodeOf<"smallMultiples"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <SmallMultiples node={node} rows={rows} />}
  </RowsFrame>
);

const timeOf = (cell: RowCell | undefined) => {
  if (cell === undefined || cell === null || !isText(cell) || cell === "") {
    return null;
  }

  const time = Date.parse(cell.length === 10 ? `${cell}T00:00:00Z` : cell);

  return Number.isFinite(time) ? time : null;
};

const Timeline = ({ node, rows }: { node: UiNodeOf<"timeline">; rows: SpecRows }) => {
  const table = useMemo(() => {
    const spans = rows.rows.flatMap((row) => {
      const start = timeOf(row[node.start]);
      const end = timeOf(row[node.end]);

      return start === null || end === null
        ? []
        : [
            {
              end,
              label: node.label === undefined ? null : textAt(row, node.label),
              lane: textAt(row, node.lane),
              start,
              status: node.status === undefined ? null : textAt(row, node.status) || null,
            },
          ];
    });

    const colors = Object.fromEntries(
      spans.flatMap((span) => {
        const fill =
          span.status === null || node.status === undefined
            ? undefined
            : cellColorOf(rows, node.status, span.status);

        return span.status === null || fill === undefined ? [] : [[span.status, fill]];
      }),
    );

    return { colors, spans };
  }, [node, rows]);

  return table.spans.length === 0 ? (
    <Notice>{node.empty ?? "No dates to place"}</Notice>
  ) : (
    <TimelineChart ariaLabel="Timeline" colors={table.colors} spans={table.spans} />
  );
};

export const SpecTimeline = ({ node }: { node: UiNodeOf<"timeline"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Timeline node={node} rows={rows} />}
  </RowsFrame>
);

const Bars = ({ node, rows }: { node: UiNodeOf<"bars">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const table = useMemo(() => {
    const categories = rows.rows.map((row) => textAt(row, node.category));
    const ownColors = node.series.length === 1 && rows.options[node.category] !== undefined;

    return {
      categories,
      series: node.series.map((entry) => ({
        colors: ownColors
          ? rows.rows.map((row) => cellColorOf(rows, node.category, row[node.category] ?? null))
          : undefined,
        label: labelOf(entry),
        values: valuesOf(rows, entry.column),
      })),
    };
  }, [node, rows]);

  return (
    <CartesianChart
      ariaLabel={node.series.map(labelOf).join(", ")}
      categories={table.categories}
      format={format}
      formatTick={formatTick}
      kind="bar"
      orientation={node.orientation ?? "horizontal"}
      series={table.series}
      stacked={node.stacked}
    />
  );
};

export const SpecBars = ({ node }: { node: UiNodeOf<"bars"> }) => (
  <RowsFrame empty={node.empty} limit={node.limit} read={useBoundRows(node.data)}>
    {(rows) => <Bars node={node} rows={rows} />}
  </RowsFrame>
);

export const SpecLeaderboard = ({ node }: { node: UiNodeOf<"leaderboard"> }) => {
  const { format } = formatsOf(node.format, node.currency);

  return (
    <RowsFrame empty={node.empty} height="h-40" read={useBoundRows(node.data)}>
      {(rows) => {
        const ranked = rows.rows
          .map((row) => ({ row, value: numberAt(row, node.value) ?? 0 }))
          .toSorted((left, right) => right.value - left.value)
          .slice(0, node.limit ?? 10);

        const top = ranked[0]?.value ?? 0;

        return (
          <ol className="flex flex-col gap-2.5">
            {ranked.map(({ row, value }, index) => (
              <li
                key={index}
                className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-x-2 text-sm"
              >
                <span className="text-xs text-muted-foreground tabular-nums">{index + 1}</span>
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{textAt(row, node.label) || NO_VALUE}</span>
                    {node.detail === undefined ? null : (
                      <span className="truncate text-xs text-muted-foreground">
                        {textAt(row, node.detail)}
                      </span>
                    )}
                  </span>
                  <span className="h-1 rounded-full bg-muted">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        background: CHART_PALETTE[0],
                        width: `${shareOf(value, top) * 100}%`,
                      }}
                    />
                  </span>
                </span>
                <span className="self-start tabular-nums">{format(value)}</span>
              </li>
            ))}
          </ol>
        );
      }}
    </RowsFrame>
  );
};

const rangesOf = (
  rows: SpecRows,
  category: string,
  low: string,
  high: string,
  value: string | undefined,
) =>
  rows.rows.flatMap((row) => {
    const [from, to] = [numberAt(row, low), numberAt(row, high)];

    return from === null || to === null
      ? []
      : [
          {
            category: textAt(row, category),
            high: to,
            low: from,
            value: value === undefined ? null : numberAt(row, value),
          },
        ];
  });

const Ranges = ({
  format: valueFormat,
  currency,
  labels,
  ranges,
  look,
}: {
  currency: string | undefined;
  format: ValueFormat | undefined;
  labels: readonly [string, string];
  ranges: ReturnType<typeof rangesOf>;
  look: "band" | "dumbbell";
}) => {
  const { format, formatTick } = formatsOf(valueFormat, currency);

  return (
    <RangeChart
      ariaLabel={labels.join(" and ")}
      format={format}
      formatTick={formatTick}
      labels={labels}
      look={look}
      ranges={ranges}
    />
  );
};

export const SpecDumbbell = ({ node }: { node: UiNodeOf<"dumbbell"> }) => (
  <RowsFrame empty={node.empty} limit={node.limit} read={useBoundRows(node.data)}>
    {(rows) => (
      <Ranges
        currency={node.currency}
        format={node.format}
        labels={[labelOf(node.from), labelOf(node.to)]}
        ranges={rangesOf(rows, node.category, node.from.column, node.to.column, undefined)}
        look="dumbbell"
      />
    )}
  </RowsFrame>
);

export const SpecIntervals = ({ node }: { node: UiNodeOf<"intervals"> }) => (
  <RowsFrame empty={node.empty} limit={node.limit} read={useBoundRows(node.data)}>
    {(rows) => (
      <Ranges
        currency={node.currency}
        format={node.format}
        labels={[`${node.low} to ${node.high}`, node.value ?? "Value"]}
        ranges={rangesOf(rows, node.category, node.low, node.high, node.value)}
        look="band"
      />
    )}
  </RowsFrame>
);

const Distribution = ({ node, rows }: { node: UiNodeOf<"distribution">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const values = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const value = numberAt(row, node.value);

        return value === null
          ? []
          : [{ group: node.by === undefined ? node.value : textAt(row, node.by), value }];
      }),
    [node, rows],
  );

  return node.kind === "box" ? (
    <BoxChart ariaLabel={node.value} format={format} formatTick={formatTick} values={values} />
  ) : (
    <HistogramChart
      ariaLabel={node.value}
      bins={node.bins}
      format={format}
      formatTick={formatTick}
      values={values}
    />
  );
};

export const SpecDistribution = ({ node }: { node: UiNodeOf<"distribution"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Distribution node={node} rows={rows} />}
  </RowsFrame>
);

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

export const SpecDonut = ({ node }: { node: UiNodeOf<"donut"> }) => (
  <RowsFrame empty={node.empty} height="h-40" read={useBoundRows(node.data)}>
    {(rows) => <Donut node={node} rows={rows} />}
  </RowsFrame>
);

export const SpecSegmentedBar = ({ node }: { node: UiNodeOf<"segmentedBar"> }) => {
  const { format } = formatsOf(node.format, node.currency);

  return (
    <RowsFrame empty={node.empty} height="h-12" read={useBoundRows(node.data)}>
      {(rows) => {
        const parts = rows.rows
          .map((row, index) => ({
            color:
              cellColorOf(rows, node.category, row[node.category] ?? null, node.colors) ??
              colorAt(index),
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
                    className="size-2 rounded-full"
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
      }}
    </RowsFrame>
  );
};

const Treemap = ({ node, rows }: { node: UiNodeOf<"treemap">; rows: SpecRows }) => {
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
      tiles={tiles}
    />
  );
};

export const SpecTreemap = ({ node }: { node: UiNodeOf<"treemap"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Treemap node={node} rows={rows} />}
  </RowsFrame>
);

const Waterfall = ({ node, rows }: { node: UiNodeOf<"waterfall">; rows: SpecRows }) => {
  const { format, formatTick } = formatsOf(node.format, node.currency);

  const steps = useMemo(
    () =>
      rows.rows.map((row) => ({
        label: textAt(row, node.category) || NO_VALUE,
        value: numberAt(row, node.value) ?? 0,
      })),
    [node, rows],
  );

  return (
    <WaterfallChart
      ariaLabel={node.value}
      format={format}
      formatTick={formatTick}
      steps={steps}
      total={node.total}
    />
  );
};

export const SpecWaterfall = ({ node }: { node: UiNodeOf<"waterfall"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Waterfall node={node} rows={rows} />}
  </RowsFrame>
);

export const SpecFunnel = ({ node }: { node: UiNodeOf<"funnel"> }) => {
  const { format } = formatsOf(node.format, node.currency);

  return (
    <RowsFrame empty={node.empty} height="h-40" read={useBoundRows(node.data)}>
      {(rows) => {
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
      }}
    </RowsFrame>
  );
};

const Flow = ({ node, rows }: { node: UiNodeOf<"flow">; rows: SpecRows }) => {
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
    />
  );
};

export const SpecFlow = ({ node }: { node: UiNodeOf<"flow"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Flow node={node} rows={rows} />}
  </RowsFrame>
);

const Scatter = ({ node, rows }: { node: UiNodeOf<"scatter">; rows: SpecRows }) => {
  const points = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const [x, y] = [numberAt(row, node.x.column), numberAt(row, node.y.column)];

        return x === null || y === null
          ? []
          : [
              {
                group: node.by === undefined ? null : textAt(row, node.by) || NO_VALUE,
                label: node.label === undefined ? null : textAt(row, node.label),
                size: node.size === undefined ? null : numberAt(row, node.size),
                x,
                y,
              },
            ];
      }),
    [node, rows],
  );

  const axes = useMemo(
    () => ({
      x: { ...formatsOf(node.xFormat, undefined), label: labelOf(node.x) },
      y: { ...formatsOf(node.yFormat, undefined), label: labelOf(node.y) },
    }),
    [node],
  );

  return (
    <ScatterChart
      ariaLabel={`${axes.y.label} by ${axes.x.label}`}
      points={points}
      trend={node.trend}
      x={axes.x}
      y={axes.y}
    />
  );
};

export const SpecScatter = ({ node }: { node: UiNodeOf<"scatter"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Scatter node={node} rows={rows} />}
  </RowsFrame>
);

const Heatmap = ({ node, rows }: { node: UiNodeOf<"heatmap">; rows: SpecRows }) => {
  const table = useMemo(
    () => ({
      cells: rows.rows.map((row) => ({
        value: numberAt(row, node.value) ?? 0,
        x: textAt(row, node.x) || NO_VALUE,
        y: textAt(row, node.y) || NO_VALUE,
      })),
      xs: [...new Set(rows.rows.map((row) => textAt(row, node.x) || NO_VALUE))],
      ys: [...new Set(rows.rows.map((row) => textAt(row, node.y) || NO_VALUE))],
    }),
    [node, rows],
  );

  return (
    <HeatmapChart
      ariaLabel={node.value}
      cells={table.cells}
      format={formatsOf(node.format, node.currency).format}
      xs={table.xs}
      ys={table.ys}
    />
  );
};

export const SpecHeatmap = ({ node }: { node: UiNodeOf<"heatmap"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => <Heatmap node={node} rows={rows} />}
  </RowsFrame>
);

export const SpecCohorts = ({ node }: { node: UiNodeOf<"cohorts"> }) => {
  const { format } = formatsOf(node.format, node.currency);

  return (
    <RowsFrame empty={node.empty} height="h-40" read={useBoundRows(node.data)}>
      {(rows) => {
        const cohorts = [...new Set(rows.rows.map((row) => textAt(row, node.cohort)))];

        const periods = [
          ...new Set(rows.rows.map((row) => numberAt(row, node.period) ?? 0)),
        ].toSorted((left, right) => left - right);

        const valueOf = (cohort: string, period: number) => {
          const row = rows.rows.find(
            (candidate) =>
              textAt(candidate, node.cohort) === cohort &&
              numberAt(candidate, node.period) === period,
          );

          return row === undefined ? null : numberAt(row, node.value);
        };

        const max = Math.max(0, ...valuesOf(rows, node.value).map((value) => value ?? 0));

        return (
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0.5 text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="px-2 py-1 text-left font-medium">Cohort</th>
                  {periods.map((period) => (
                    <th key={period} className="px-2 py-1 text-center font-medium tabular-nums">
                      {period}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cohorts.map((cohort) => (
                  <tr key={cohort}>
                    <th scope="row" className="px-2 py-1 text-left font-normal whitespace-nowrap">
                      {cohort}
                    </th>
                    {periods.map((period) => {
                      const value = valueOf(cohort, period);
                      const share = value === null ? 0 : shareOf(value, max);

                      return (
                        <td
                          key={period}
                          className={cn(
                            "rounded-sm px-2 py-1.5 text-center tabular-nums",
                            share > 0.55 && "text-background",
                          )}
                          style={{ background: value === null ? undefined : shadeOf(share) }}
                        >
                          {value === null ? "" : format(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }}
    </RowsFrame>
  );
};

const GeoMap = ({ node, rows }: { node: UiNodeOf<"geoMap">; rows: SpecRows }) => {
  const regions = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const value = numberAt(row, node.value);
        const region = textAt(row, node.region);

        return value === null || region === "" ? [] : [{ region, value }];
      }),
    [node, rows],
  );

  return (
    <ChoroplethChart
      ariaLabel={node.value}
      format={formatsOf(node.format, node.currency).format}
      regions={regions}
      scope={node.scope ?? "world"}
    />
  );
};

const MAP_LOADING = <Skeleton className="aspect-[2/1] w-full" />;

export const SpecGeoMap = ({ node }: { node: UiNodeOf<"geoMap"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => (
      <Suspense fallback={MAP_LOADING}>
        <GeoMap node={node} rows={rows} />
      </Suspense>
    )}
  </RowsFrame>
);

const PointMap = ({ node, rows }: { node: UiNodeOf<"pointMap">; rows: SpecRows }) => {
  const places = useMemo(
    () =>
      rows.rows.flatMap((row) => {
        const [latitude, longitude] = [numberAt(row, node.latitude), numberAt(row, node.longitude)];

        return latitude === null || longitude === null
          ? []
          : [
              {
                label: node.label === undefined ? null : textAt(row, node.label),
                latitude,
                longitude,
                size: node.size === undefined ? null : numberAt(row, node.size),
              },
            ];
      }),
    [node, rows],
  );

  return (
    <PointMapChart
      ariaLabel={node.label ?? "Places"}
      format={formatsOf(node.format, node.currency).format}
      places={places}
      scope={node.scope ?? "world"}
    />
  );
};

export const SpecPointMap = ({ node }: { node: UiNodeOf<"pointMap"> }) => (
  <RowsFrame empty={node.empty} read={useBoundRows(node.data)}>
    {(rows) => (
      <Suspense fallback={MAP_LOADING}>
        <PointMap node={node} rows={rows} />
      </Suspense>
    )}
  </RowsFrame>
);

/** A stat's or a kpi's number with its change: `previous` a literal or a ref, read alike. */
export const useShownChange = (value: number | DataRef, previous: number | DataRef | undefined) => {
  const shown = useShown(value);
  const before = useShown(previous ?? Number.NaN);

  return joinReads(shown, before, (now, then) => ({
    data: { before: previous === undefined ? null : numberOf(then), shown: now },
    kind: "ready",
  })) satisfies ReadState<{ before: number | null; shown: Scalar | undefined }>;
};
