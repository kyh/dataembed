import type { Cell, Column, Row, RowData, Table, TableFeatures } from "@tanstack/react-table";

import { getHasCustomCell } from "../data-grid-columns.ts";
import type { DataGridFeatures } from "../data-grid-features.ts";

export type DataGridTable = Table<DataGridFeatures, RowData>;

export type DataGridColumn = Column<DataGridFeatures, RowData>;

export type DataGridCell = Cell<DataGridFeatures, RowData>;

export type DataGridRow = Row<DataGridFeatures, RowData>;

const isDataGridTable = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
): table is DataGridTable & Table<TFeatures, TData> =>
  "dataGridDataFeature" in table.options.features;

export const asDataGrid = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
) => {
  if (!isDataGridTable(table)) {
    throw new Error("Data grid features must be installed together through `dataGridFeatures`");
  }

  return table;
};

export const getIsTableReadOnly = (table: DataGridTable) =>
  Boolean(table.options.readOnly) || !table.options.onCellsUpdate;

export const getColumnVariant = (table: DataGridTable, columnId: string) =>
  table.getAllFlatColumnsById()[columnId]?.columnDef.meta?.cell?.variant;

export const getCanEditColumn = (column: DataGridColumn) => {
  const { table } = column;

  if (getIsTableReadOnly(table)) {
    return false;
  }

  return getHasCustomCell(column)
    ? column.columnDef.enableCellEditing === true
    : column.columnDef.enableCellEditing !== false;
};

export const getCanEditCell = (table: DataGridTable, columnId: string) => {
  const column = table.getAllFlatColumnsById()[columnId];

  return column ? getCanEditColumn(column) : false;
};
