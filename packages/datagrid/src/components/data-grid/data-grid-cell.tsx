"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getHasCustomCell } from "../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../lib/data-grid-types";
import { CheckboxCell } from "./cells/checkbox-cell";
import { CustomCell } from "./cells/custom-cell";
import { DateCell } from "./cells/date-cell";
import { LongTextCell } from "./cells/long-text-cell";
import { MultiSelectCell } from "./cells/multi-select-cell";
import { NumberCell } from "./cells/number-cell";
import { SelectCell } from "./cells/select-cell";
import { ShortTextCell } from "./cells/short-text-cell";
import { UrlCell } from "./cells/url-cell";

const DataGridCellImpl = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  if (getHasCustomCell(props.cell.column)) {
    return <CustomCell {...props} />;
  }
  switch (props.cell.column.columnDef.meta?.cell?.variant) {
    case "long-text": {
      return <LongTextCell {...props} />;
    }
    case "number": {
      return <NumberCell {...props} />;
    }
    case "url": {
      return <UrlCell {...props} />;
    }
    case "checkbox": {
      return <CheckboxCell {...props} />;
    }
    case "select": {
      return <SelectCell {...props} />;
    }
    case "multi-select": {
      return <MultiSelectCell {...props} />;
    }
    case "date": {
      return <DateCell {...props} />;
    }
    default: {
      return <ShortTextCell {...props} />;
    }
  }
};

const getIsSameCell = <TData extends RowData>(
  previous: DataGridCellProps<TData>,
  next: DataGridCellProps<TData>,
): boolean => {
  if (
    previous.columnIndex !== next.columnIndex ||
    previous.isFocused !== next.isFocused ||
    previous.isEditing !== next.isEditing ||
    previous.isSelected !== next.isSelected ||
    previous.isSearchMatch !== next.isSearchMatch ||
    previous.isActiveSearchMatch !== next.isActiveSearchMatch ||
    previous.readOnly !== next.readOnly ||
    previous.rowHeight !== next.rowHeight ||
    previous.width !== next.width ||
    previous.cell.row.id !== next.cell.row.id ||
    previous.cell.column.id !== next.cell.column.id ||
    previous.cell.column.columnDef !== next.cell.column.columnDef
  ) {
    return false;
  }
  // Custom cells may read anything on the row (e.g. overlay status), so compare the row.
  if (getHasCustomCell(next.cell.column)) {
    return previous.cell.row.original === next.cell.row.original;
  }
  return previous.cell.getValue<CellValue>() === next.cell.getValue<CellValue>();
};

/** One data cell: a core variant editor, or the column's custom renderer. */
// SAFETY: React.memo erases the generic parameter; the memoized component renders exactly
// DataGridCellImpl, so restoring its generic signature is sound.
export const DataGridCell = React.memo(DataGridCellImpl, getIsSameCell) as typeof DataGridCellImpl;
