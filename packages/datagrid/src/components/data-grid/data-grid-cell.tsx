"use client";

import type { RowData } from "@tanstack/react-table";
import {
  BaselineIcon,
  CalendarIcon,
  CheckSquareIcon,
  HashIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  TextInitialIcon,
} from "lucide-react";
import * as React from "react";

import { getHasCustomCell } from "../../lib/data-grid-columns.ts";
import { getIsSameCellFocus } from "../../lib/data-grid-edit.ts";
import type {
  CellValue,
  CellVariant,
  DataGridCellProps,
  SvgIcon,
} from "../../lib/data-grid-types.ts";
import { memoGeneric } from "../../lib/memo-generic.ts";
import { CheckboxCell } from "./cells/checkbox-cell.tsx";
import { CustomCell } from "./cells/custom-cell.tsx";
import { DateCell } from "./cells/date-cell.tsx";
import { LongTextCell } from "./cells/long-text-cell.tsx";
import { MultiSelectCell } from "./cells/multi-select-cell.tsx";
import { NumberCell } from "./cells/number-cell.tsx";
import { SelectCell } from "./cells/select-cell.tsx";
import { ShortTextCell } from "./cells/short-text-cell.tsx";
import { UrlCell } from "./cells/url-cell.tsx";

interface CellKind {
  Cell: <TData extends RowData>(props: DataGridCellProps<TData>) => React.JSX.Element;
  icon: SvgIcon;
}

/** Each core variant's cell and header icon: a variant missing either doesn't compile. */
export const CELL_KINDS = {
  checkbox: { Cell: CheckboxCell, icon: CheckSquareIcon },
  date: { Cell: DateCell, icon: CalendarIcon },
  "long-text": { Cell: LongTextCell, icon: TextInitialIcon },
  "multi-select": { Cell: MultiSelectCell, icon: ListChecksIcon },
  number: { Cell: NumberCell, icon: HashIcon },
  select: { Cell: SelectCell, icon: ListIcon },
  "short-text": { Cell: ShortTextCell, icon: BaselineIcon },
  url: { Cell: UrlCell, icon: LinkIcon },
} satisfies Record<CellVariant, CellKind>;

const DataGridCellImpl = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  if (getHasCustomCell(props.cell.column)) {
    return <CustomCell {...props} />;
  }

  const { Cell } = CELL_KINDS[props.cell.column.columnDef.meta?.cell?.variant ?? "short-text"];

  return <Cell {...props} />;
};

const getIsSameCell = <TData extends RowData>(
  previous: DataGridCellProps<TData>,
  next: DataGridCellProps<TData>,
) => {
  if (
    previous.columnIndex !== next.columnIndex ||
    !getIsSameCellFocus(previous.focus, next.focus) ||
    previous.isSelected !== next.isSelected ||
    previous.readOnly !== next.readOnly ||
    previous.rowHeight !== next.rowHeight ||
    previous.width !== next.width ||
    previous.cell.row.id !== next.cell.row.id ||
    previous.cell.column.id !== next.cell.column.id ||
    previous.cell.column.columnDef !== next.cell.column.columnDef
  ) {
    return false;
  }

  if (getHasCustomCell(next.cell.column)) {
    return previous.cell.row.original === next.cell.row.original;
  }

  return previous.cell.getValue<CellValue>() === next.cell.getValue<CellValue>();
};

export const DataGridCell = memoGeneric(DataGridCellImpl, getIsSameCell);
