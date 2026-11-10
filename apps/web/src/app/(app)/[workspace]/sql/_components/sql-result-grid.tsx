"use client";

import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";

import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { ALL_ROWS_LOADED } from "@repo/datagrid/lib/data-grid-rows-status";
import type { GridRowsStatus } from "@repo/datagrid/lib/data-grid-rows-status";
import { useElementHeight } from "@/hooks/use-element-height";

type ResultRow = readonly (string | null)[];

const COLUMN_WIDTH = 180;
const REPLACING: GridRowsStatus = { kind: "replacing", total: null };

/**
 * A column per result column, by position: a query may name two the same (`select 1, 1`). Not
 * sortable here: the query's ORDER BY is the order, and its values are all text.
 */
const resultColumns = (result: SqlResult): ColumnDef<DataGridFeatures, ResultRow>[] =>
  result.columns.map((column, index) => ({
    accessorFn: (row) => row[index] ?? null,
    enableCellEditing: false,
    enableSorting: false,
    id: `c${index}`,
    meta: { label: column.name },
    size: COLUMN_WIDTH,
  }));

const rowId = (_row: ResultRow, index: number) => String(index);

/** A query's rows, read-only, filling the space below the editor; replaced while `busy`. */
export const SqlResultGrid = ({ busy, result }: { busy: boolean; result: SqlResult }) => {
  const { height, ref } = useElementHeight();
  const columns = useMemo(() => resultColumns(result), [result]);
  const grid = useDataGrid<ResultRow>({ columns, data: result.rows, getRowId: rowId });
  return (
    <div ref={ref} className="min-h-0 flex-1 px-4 pb-4">
      <DataGrid
        {...grid}
        height={height}
        status={busy ? REPLACING : ALL_ROWS_LOADED}
        emptyState={<p className="p-4 text-sm text-muted-foreground">No rows.</p>}
      />
    </div>
  );
};
