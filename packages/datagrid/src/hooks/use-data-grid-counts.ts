import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import type { DataGridFeatures } from "../lib/data-grid-features";

export interface DataGridCounts {
  /** Rows currently loaded into the grid (not the server's total). */
  loadedRowCount: number;
  /** Rows checked in the select column. */
  selectedRowCount: number;
}

/** Live loaded/selected row counts, for a "50 of ~1,200 · 3 selected" status line. */
export const useDataGridCounts = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
): DataGridCounts => {
  const { rowSelection } = table.atoms;
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const subscription = rowSelection.subscribe(onChange);
      return () => subscription.unsubscribe();
    },
    [rowSelection],
  );
  const getSelectedRowCount = React.useCallback(
    () => Object.keys(rowSelection.get()).length,
    [rowSelection],
  );
  const selectedRowCount = React.useSyncExternalStore(
    subscribe,
    getSelectedRowCount,
    getSelectedRowCount,
  );
  return { loadedRowCount: table.getRowModel().rows.length, selectedRowCount };
};
