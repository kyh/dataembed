"use client";

import type { SqlResult } from "@repo/contract/sql/sql-schema";
import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { useDataGrid } from "@repo/datagrid/hooks/use-data-grid";
import { useElementHeight } from "@repo/datagrid/hooks/use-element-height";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import { ALL_ROWS_LOADED } from "@repo/datagrid/lib/data-grid-rows-status";
import type { GridRowsStatus } from "@repo/datagrid/lib/data-grid-rows-status";
import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";

type ResultRow = readonly (string | null)[];

const COLUMN_WIDTH = 180;
const REPLACING: GridRowsStatus = { kind: "replacing", total: null };

const resultColumns = (result: SqlResult) =>
  result.columns.map((column, index) => ({
    accessorFn: (row) => row[index] ?? null,
    enableCellEditing: false,
    enableHiding: false,
    enableSorting: false,
    id: `c${index}`,
    meta: { label: column.name },
    size: COLUMN_WIDTH,
  })) satisfies ColumnDef<DataGridFeatures, ResultRow>[];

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
