"use client";

import { countLabel } from "@repo/contract/record/record-schema";
import { formatCount } from "@repo/contract/text";
import type { RowData, Table } from "@tanstack/react-table";
import { cn } from "cn";
import type * as React from "react";

import { useSelectedRowIds } from "../../hooks/use-data-grid-selection.ts";
import type { DataGridFeatures } from "../../lib/data-grid-features.ts";
import type { GridRowsStatus } from "../../lib/data-grid-rows-status.ts";

const ROW_NOUN = { one: "row", other: "rows" };

interface DataGridRowCountProps<TData extends RowData> extends React.ComponentProps<"span"> {
  /** Offered while the total is an estimate or a floor: a click asks for the exact count. */
  exactCount?: { counting: boolean; failed: boolean; onCount: () => void };
  /** The rows' noun, or null where the page already names them ("Deals | 30"). */
  noun?: { one: string; other: string } | null;
  /** The grid's `status`: its total, and whether pages past the loaded rows remain. */
  status: GridRowsStatus;
  table: Table<DataGridFeatures, TData>;
}

const getCountText = (
  status: GridRowsStatus,
  loadedRowCount: number,
  noun: { one: string; other: string } | null,
) => {
  if (status.kind === "loading" || status.kind === "failed") {
    return null;
  }

  const { total } = status;
  const count = total?.count ?? loadedRowCount;
  const label = noun === null ? "" : ` ${count === 1 ? noun.one : noun.other}`;

  if (total === null) {
    const hasMore = status.kind === "ready" && status.more.kind !== "none";

    return `${formatCount(count)}${hasMore ? "+" : ""}${label}`;
  }

  const totalText = `${countLabel(total)}${label}`;

  return loadedRowCount < count ? `${formatCount(loadedRowCount)} of ${totalText}` : totalText;
};

/**
 * "50 of ~1,200 rows · 3 selected", or "100+ rows" with no total while pages remain. It says
 * nothing until the rows load, yet stays mounted, so its live region announces the count.
 */
export const DataGridRowCount = <TData extends RowData>({
  className,
  exactCount,
  noun = ROW_NOUN,
  status,
  table,
  ...props
}: DataGridRowCountProps<TData>) => {
  const selectedRowCount = useSelectedRowIds(table).length;
  const countText = getCountText(status, table.getRowModel().rows.length, noun);
  const total = status.kind === "ready" || status.kind === "replacing" ? status.total : null;
  const countable = exactCount !== undefined && total !== null && total.kind !== "exact";

  return (
    <span
      data-slot="data-grid-row-count"
      aria-live="polite"
      className={cn("text-sm text-muted-foreground tabular-nums", className)}
      {...props}
    >
      {countText === null ? null : (
        <>
          {countable ? (
            <button
              type="button"
              title="Count exactly"
              disabled={exactCount.counting}
              className="cursor-pointer underline decoration-dotted underline-offset-2 hover:text-foreground disabled:cursor-default disabled:no-underline"
              onClick={() => {
                exactCount.onCount();
              }}
            >
              {countText}
            </button>
          ) : (
            countText
          )}
          {countable && exactCount.counting ? " · counting…" : null}
          {countable && exactCount.failed ? " · couldn't count, try again" : null}
          {selectedRowCount > 0 ? ` · ${formatCount(selectedRowCount)} selected` : null}
        </>
      )}
    </span>
  );
};
