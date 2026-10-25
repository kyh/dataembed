"use client";

import type { RowData, Table } from "@tanstack/react-table";
import type * as React from "react";

import { cn } from "cn";

import { useDataGridCounts } from "../../hooks/use-data-grid-counts";
import type { DataGridFeatures } from "../../lib/data-grid-features";

/** Pinned, so the server's render and the viewer's hydration agree (any locale's digits differ). */
const numberFormat = new Intl.NumberFormat("en-US");
const ROW_NOUN = { one: "row", other: "rows" };

interface DataGridRowCountProps<TData extends RowData> extends React.ComponentProps<"p"> {
  /** Whether `total` is an estimate (shown as "~1,200"). */
  isTotalEstimate?: boolean;
  /** Label for one row / many rows. Defaults to "row" / "rows". */
  noun?: { one: string; other: string };
  table: Table<DataGridFeatures, TData>;
  /** The server's total row count, when known. */
  total?: number;
}

/**
 * "50 of ~1,200 rows · 3 selected". Pair `total` with the list query's (estimated) count;
 * without it the loaded count is shown.
 */
export const DataGridRowCount = <TData extends RowData>({
  className,
  isTotalEstimate = false,
  noun = ROW_NOUN,
  table,
  total,
  ...props
}: DataGridRowCountProps<TData>) => {
  const { loadedRowCount, selectedRowCount } = useDataGridCounts(table);
  const count = total ?? loadedRowCount;
  const label = count === 1 ? noun.one : noun.other;
  const totalText = `${isTotalEstimate ? "~" : ""}${numberFormat.format(count)} ${label}`;
  const loadedText =
    total !== undefined && loadedRowCount < total
      ? `${numberFormat.format(loadedRowCount)} of ${totalText}`
      : totalText;

  return (
    <p
      data-slot="data-grid-row-count"
      aria-live="polite"
      className={cn("text-sm text-muted-foreground tabular-nums", className)}
      {...props}
    >
      {loadedText}
      {selectedRowCount > 0 ? ` · ${numberFormat.format(selectedRowCount)} selected` : null}
    </p>
  );
};
