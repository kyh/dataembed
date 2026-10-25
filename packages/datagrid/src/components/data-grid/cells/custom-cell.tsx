"use client";

import { flexRender } from "@tanstack/react-table";
import type { RowData } from "@tanstack/react-table";

import type { DataGridCellProps } from "../../../lib/data-grid-types";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";

/**
 * A column's own `columnDef.cell` inside the grid's cell chrome (focus, selection, search
 * highlight, row-height clamping). The renderer gets the usual `CellContext`; editable custom
 * cells (`enableCellEditing: true`) check `cell.getIsEditing()` and write with `cell.setValue()`.
 */
export const CustomCell = <TData extends RowData>(props: DataGridCellProps<TData>) => (
  <DataGridCellWrapper<TData> {...props}>
    {flexRender(props.cell.column.columnDef.cell, props.cell.getContext())}
  </DataGridCellWrapper>
);
