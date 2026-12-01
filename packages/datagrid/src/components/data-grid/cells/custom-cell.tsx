"use client";

import { flexRender } from "@tanstack/react-table";
import type { RowData } from "@tanstack/react-table";

import type { DataGridCellProps } from "../../../lib/data-grid-types.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";

/**
 * A column's own `columnDef.cell` inside the grid's cell chrome (focus, selection highlight,
 * row-height clamping). The renderer gets the usual `CellContext`; an editable custom cell
 * (`enableCellEditing: true`) renders its editor while `cell.getEditSession()` is set and ends
 * with `cell.endEdit({ kind: "pick", value })` or `cell.endEdit(CANCEL)`.
 */
export const CustomCell = <TData extends RowData>(props: DataGridCellProps<TData>) => (
  <DataGridCellWrapper<TData> {...props}>
    {flexRender(props.cell.column.columnDef.cell, props.cell.getContext())}
  </DataGridCellWrapper>
);
