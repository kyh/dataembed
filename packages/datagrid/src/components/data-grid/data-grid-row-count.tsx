"use client";

import type { RowData, Table } from "@tanstack/react-table";
import type * as React from "react";

import { cn } from "cn";

import { useSelectedRowIds } from "../../hooks/use-data-grid-selection";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { GridRowsStatus } from "../../lib/data-grid-rows-status";

/** Pinned, so the server's render and the viewer's hydration agree (any locale's digits differ). */
const numberFormat = new Intl.NumberFormat("en-US");
const ROW_NOUN = { one: "row", other: "rows" };

interface DataGridRowCountProps<TData extends RowData> extends React.ComponentProps<"p"> {
  noun?: { one: string; other: string };
  /** The grid's `status`: its total, and whether pages past the loaded rows remain. */
  status: GridRowsStatus;
  table: Table<DataGridFeatures, TData>;
}

const getCountText = (
  status: GridRowsStatus,
  loadedRowCount: number,
  noun: { one: string; other: string },
): string | null => {
  if (status.kind === "loading" || status.kind === "failed") {
    return null;
  }
  const { total } = status;
  const count = total?.count ?? loadedRowCount;
  const label = count === 1 ? noun.one : noun.other;
  if (total === null) {
    const hasMore = status.kind === "ready" && status.more.kind !== "none";
    return `${numberFormat.format(count)}${hasMore ? "+" : ""} ${label}`;
  }
  const totalText = `${total.exact ? "" : "~"}${numberFormat.format(count)} ${label}`;
  return loadedRowCount < count
    ? `${numberFormat.format(loadedRowCount)} of ${totalText}`
    : totalText;
};

/**
 * "50 of ~1,200 rows · 3 selected", or "100+ rows" with no total while pages remain. It says
 * nothing until the rows load, yet stays mounted, so its live region announces the count.
 */
export const DataGridRowCount = <TData extends RowData>({
  className,
  noun = ROW_NOUN,
  status,
  table,
  ...props
}: DataGridRowCountProps<TData>) => {
  const selectedRowCount = useSelectedRowIds(table).length;
  const countText = getCountText(status, table.getRowModel().rows.length, noun);

  return (
    <p
      data-slot="data-grid-row-count"
      aria-live="polite"
      className={cn("text-sm text-muted-foreground tabular-nums", className)}
      {...props}
    >
      {countText === null ? null : (
        <>
          {countText}
          {selectedRowCount > 0 ? ` · ${numberFormat.format(selectedRowCount)} selected` : null}
        </>
      )}
    </p>
  );
};
