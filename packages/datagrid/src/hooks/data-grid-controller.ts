import type { RowData, Table } from "@tanstack/react-table";
import type { Virtualizer } from "@tanstack/react-virtual";
import type * as React from "react";

import type { DataGridFeatures } from "../lib/data-grid-features";
import type { CellPosition, Direction } from "../lib/data-grid-types";

/** The cell (and column, when it is a different one) to focus after a row was added. */
export interface RowAddResult {
  columnId?: string;
  rowId: string;
}

export type RowAddTrigger =
  | {
      event?: React.KeyboardEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>;
      reason: "add-row-press";
    }
  | { afterRowId: string; event: KeyboardEvent; reason: "insert-below" }
  | { event?: undefined; reason: "paste" };

/** What `onRowAdd` receives: why a row is being added, and `cancel()` to keep focus put. */
export type RowAddEventDetails = RowAddTrigger & { cancel: () => void };

export type RowAddHandler = (
  details: RowAddEventDetails,
) => Promise<RowAddResult | null> | RowAddResult | null;

/** DOM refs the grid component attaches and the hooks read. */
export interface DataGridRefs<TData extends RowData> {
  columnVirtualizerRef: React.RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  footerRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  rowMapRef: React.RefObject<Map<number, HTMLDivElement>>;
  rowVirtualizerRef: React.RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  tableRef: React.RefObject<Table<DataGridFeatures, TData> | null>;
}

export interface PendingFocus {
  cell: CellPosition;
  shouldScroll: boolean;
}

export interface RevealCellOptions {
  shouldFocus: boolean;
  shouldScroll: boolean;
}

/**
 * Focus and editing operations shared by the grid's keyboard, pointer and focus hooks. All of
 * them read the table through `tableRef`, so they are stable for the grid's lifetime.
 */
export interface DataGridController<TData extends RowData> extends DataGridRefs<TData> {
  /** Calls `onRowAdd`; focuses `getColumnId(result)` in the new row when given. */
  addRow: (
    trigger: RowAddTrigger,
    getColumnId?: (result: RowAddResult) => string | undefined,
  ) => Promise<void>;
  blurCell: () => void;
  /** Whether `onRowAdd` is set (Shift+Enter inserts a row, the footer shows "Add row"). */
  canAddRow: boolean;
  clearPendingFocus: () => void;
  deleteRows: (rowIds: string[]) => Promise<void>;
  dir: Direction;
  focusCell: (rowId: string, columnId: string) => void;
  focusCellElement: (cell: CellPosition, shouldScroll?: boolean) => void;
  getColumnIds: () => string[];
  getFocusedCell: () => CellPosition | null;
  getIsDataColumnId: (columnId: string) => boolean;
  getNavigableColumnIds: () => string[];
  /** A focus request waiting for its (virtualized) cell to mount. */
  getPendingFocus: () => PendingFocus | null;
  getRowIdAt: (rowIndex: number) => string | undefined;
  getRowIndex: (rowId: string) => number;
  revealCell: (cell: CellPosition, options: RevealCellOptions) => boolean;
  selectRange: (start: CellPosition, end: CellPosition) => void;
  /** Lets one Tab press leave the grid instead of landing on its container. */
  skipDataGridTabStop: () => void;
  startEditing: (rowId: string, columnId: string) => void;
}
