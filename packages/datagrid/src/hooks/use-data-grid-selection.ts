import { shallow, useSelector } from "@tanstack/react-store";
import type { RowData, Table } from "@tanstack/react-table";

import type { DataGridFeatures } from "../lib/data-grid-features";

const NO_ROW_IDS: readonly string[] = [];

/**
 * The checked rows that are loaded, in display order: what the action bar, the row count and a
 * page's selection read. The same array until they change.
 */
export const useSelectedRowIds = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
): readonly string[] =>
  // Not memoized: re-run on each render, the selector sees rows that left `data` since.
  useSelector(
    table.store,
    () => {
      const selection = table.getSelection();
      return selection.kind === "rows" ? selection.rowIds : NO_ROW_IDS;
    },
    { compare: shallow },
  );
