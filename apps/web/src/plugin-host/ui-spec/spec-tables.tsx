"use client";

import { numberAt, optionAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { UiNodeOf } from "@repo/contract/plugin/ui-spec";
import { isNumber } from "@repo/contract/value/value-schema";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import { CHART_PALETTE, shadeOf, shareOf } from "@repo/ui/lib/chart-kit";
import { cn } from "cn";

import { NO_VALUE } from "#/components/charts/measure-text.ts";

import { formatsOf } from "./spec-format.ts";
import { chartWithRows, RowsFrame, valuesOf } from "./spec-rows-frame.tsx";
import { useBoundRows } from "./use-bound-rows.ts";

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

export const SpecCohorts = chartWithRows<UiNodeOf<"cohorts">>(({ node, rows }) => {
  const { format } = formatsOf(node.format, node.currency);

  const cohorts = [...new Set(rows.rows.map((row) => textAt(row, node.cohort)))];

  const periods = [...new Set(rows.rows.map((row) => numberAt(row, node.period) ?? 0))].toSorted(
    (left, right) => left - right,
  );

  const valueOf = (cohort: string, period: number) => {
    const row = rows.rows.find(
      (candidate) =>
        textAt(candidate, node.cohort) === cohort && numberAt(candidate, node.period) === period,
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
}, "h-40");
