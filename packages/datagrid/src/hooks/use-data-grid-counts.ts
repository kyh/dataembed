import { useSelector } from "@tanstack/react-store";
import type { RowData, Table } from "@tanstack/react-table";

import type { DataGridFeatures } from "../lib/data-grid-features";

interface DataGridCounts {
  /** Rows currently loaded into the grid (not the server's total). */
  loadedRowCount: number;
  /** Rows checked in the select column. */
  selectedRowCount: number;
}

/** Live loaded/selected row counts, for a "50 of ~1,200 · 3 selected" status line. */
export const useDataGridCounts = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
): DataGridCounts => {
  const selectedRowCount = useSelector(
    table.atoms.rowSelection,
    (rowSelection) => Object.keys(rowSelection).length,
  );
  return { loadedRowCount: table.getRowModel().rows.length, selectedRowCount };
};
