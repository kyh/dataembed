"use client";

import type { SelectOptionColor } from "@repo/contract/field/field-schema";
import type { RowCell, SpecRows } from "@repo/contract/plugin/spec-rows";
import { numberAt, optionAt, textAt } from "@repo/contract/plugin/spec-rows";
import type { SeriesRef } from "@repo/contract/plugin/ui-spec-refs";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { Skeleton } from "@repo/ui/components/skeleton";
import { cn } from "cn";
import type { ReactNode } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { OPTION_FILLS } from "#/components/charts/option-fills.ts";

import { useBoundRows } from "./use-bound-rows.ts";

export const labelOf = (series: SeriesRef) => series.label ?? series.column;

export const Notice = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
);

export const RowsFrame = ({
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

export const chartWithRows = <T extends { data: string; empty?: string; limit?: number }>(
  Chart: (props: { node: T; rows: SpecRows }) => ReactNode,
  height?: string,
) =>
  function BoundChart({ node }: { node: T }) {
    return (
      <RowsFrame
        empty={node.empty}
        height={height}
        limit={node.limit}
        read={useBoundRows(node.data)}
      >
        {(rows) => <Chart node={node} rows={rows} />}
      </RowsFrame>
    );
  };

const optionFill = (color: SelectOptionColor | undefined) =>
  color === undefined ? undefined : OPTION_FILLS[color];

export const cellColorOf = (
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

export const valuesOf = (rows: SpecRows, column: string) =>
  rows.rows.map((row) => numberAt(row, column));
