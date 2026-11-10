import type { RowData, Table } from "@tanstack/react-table";
import type { Virtualizer } from "@tanstack/react-virtual";
import type * as React from "react";

import type { DataGridFeatures } from "../lib/data-grid-features";
import type { CellPosition } from "../lib/data-grid-types";

export interface PendingFocus {
  cell: CellPosition;
  shouldScroll: boolean;
}

export interface RevealCellOptions {
  shouldFocus: boolean;
  shouldScroll: boolean;
}

/**
 * Focus operations shared by the grid's keyboard, pointer and focus hooks, plus the
 * DOM refs the grid component attaches. All of them read the table through `tableRef`, so they
 * are stable for the grid's lifetime.
 */
export interface DataGridController<TData extends RowData> {
  blurCell: () => void;
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  /** Moves focus to the cell (checked rows stay) and onto its element. */
  focusCell: (rowId: string, columnId: string) => void;
  focusCellElement: (cell: CellPosition, shouldScroll?: boolean) => void;
  footerRef: React.RefObject<HTMLDivElement | null>;
  getColumnIds: () => string[];
  getFocusedCell: () => CellPosition | null;
  getIsDataColumnId: (columnId: string) => boolean;
  getNavigableColumnIds: () => string[];
  getRowIdAt: (rowIndex: number) => string | undefined;
  getRowIndex: (rowId: string) => number;
  headerRef: React.RefObject<HTMLDivElement | null>;
  revealCell: (cell: CellPosition, options: RevealCellOptions) => boolean;
  rowVirtualizerRef: React.RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  selectRange: (start: CellPosition, end: CellPosition) => void;
  /** Lets one Tab press leave the grid instead of landing on its container. */
  skipDataGridTabStop: () => void;
  tableRef: React.RefObject<Table<DataGridFeatures, TData> | null>;
}
