import { useIsHydrated } from "@base-ui/utils/hydration";
import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { useTable } from "@tanstack/react-table";
import type {
  ColumnDef,
  OnChangeFn,
  ReactTable,
  RowData,
  Table,
  TableOptions,
  TableState,
} from "@tanstack/react-table";
import type { Virtualizer } from "@tanstack/react-virtual";
import * as React from "react";

import { toast } from "@repo/ui/components/sonner";

import {
  getDataColumnIds,
  getDisplayColumns,
  getIsDataColumn,
  getRowIndexById,
  renderDefaultCell,
  renderDefaultHeader,
  SELECT_COLUMN_ID,
} from "../lib/data-grid-columns";
import { getCellElement, getCellFocusTarget, scrollCellIntoView } from "../lib/data-grid-dom";
import { CANCEL } from "../lib/data-grid-edit";
import { dataGridFeatures } from "../lib/data-grid-features";
import type { DataGridFeatures } from "../lib/data-grid-features";
import { getFocusedCellPosition, getIsSameCell } from "../lib/data-grid-layout";
import type { CellPosition, DataGridNotice } from "../lib/data-grid-types";
import { getViewHandlers, getViewState } from "../lib/view-layout";
import type { GridView, ViewColumnIds, ViewHandlers, ViewState } from "../lib/view-layout";
import type { DataGridController, PendingFocus, RevealCellOptions } from "./data-grid-controller";
import { useDataGridFocus } from "./use-data-grid-focus";
import { useDataGridKeyboard } from "./use-data-grid-keyboard";
import {
  useDataGridBodyHandlers,
  useDataGridDragSelection,
  useDataGridOutsideClick,
} from "./use-data-grid-pointer";

const VIEWPORT_OFFSET = 1;
const MIN_COLUMN_SIZE = 60;
const MAX_COLUMN_SIZE = 800;

/** The state slices whose changes re-render the grid shell (everything else is per row/cell). */
const selectGridLayoutState = (state: TableState<DataGridFeatures>) => ({
  columnOrder: state.columnOrder,
  columnPinning: state.columnPinning,
  columnSizing: state.columnSizing,
  columnVisibility: state.columnVisibility,
  rowAdd: state.rowAdd,
  rowHeight: state.rowHeight,
  sorting: state.sorting,
});

/**
 * The grid owns its selection (read it with `table.getSelection()`, change it with
 * `table.select()`), its one row add (`table.getRowAddStatus()`, `table.addRow()`), and its
 * pending cut and paste (`table.pasteCells()`, `table.confirmPaste()`, `table.cancelCut()`).
 */
type GridOwnedState = "cellSelection" | "checkedRows" | "paste" | "pendingCut" | "rowAdd";

/** What `view` controls: pass a view, or leave them to the grid. */
type ViewOwnedState = keyof ViewState;

export interface UseDataGridProps<TData extends RowData> extends Omit<
  TableOptions<DataGridFeatures, TData>,
  | "autoResetCellSelection"
  | "features"
  | "getRowId"
  | "onCellSelectionChange"
  | "onCheckedRowsChange"
  | "onNotice"
  | "onPasteChange"
  | "onPendingCutChange"
  | "onRowAddChange"
  | "state"
  | keyof ViewHandlers
> {
  /**
   * The row's stable id (e.g. the record id). Edits, selection and focus are keyed by
   * it, so it must survive server-side sorting and refetches.
   */
  getRowId: (row: TData, index: number) => string;
  /** The grid's resizes, reorders, pins, hides, sorts and row height, as updates to `view`. */
  onViewChange?: OnChangeFn<GridView>;
  state?: Omit<
    NonNullable<TableOptions<DataGridFeatures, TData>["state"]>,
    GridOwnedState | ViewOwnedState
  >;
  /**
   * A saved view the grid lays out by: its columns by data column id (the utility columns before
   * the first data column stay first, pinned), its sorts and its row height. Without it the grid
   * keeps them itself.
   */
  view?: GridView;
}

/** The grid-shell state `useDataGrid` re-renders on (available as `table.state`). */
export type DataGridLayoutState = ReturnType<typeof selectGridLayoutState>;

/** The table `useDataGrid` returns: core table APIs plus React's `table.state` / `Subscribe`. */
export type DataGridTable<TData extends RowData> = ReactTable<
  DataGridFeatures,
  TData,
  DataGridLayoutState
>;

export interface UseDataGridReturn<TData extends RowData> {
  adjustLayout: boolean;
  columnSizeVars: Record<string, number>;
  columnVirtualizerRef: React.RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  /** Focuses a cell focus was sent to before it mounted, once it has (`DataGrid` runs it). */
  completePendingFocus: () => void;
  dataGridBodyProps: React.ComponentProps<"div">;
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  footerRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  rowVirtualizerRef: React.RefObject<Virtualizer<HTMLDivElement, Element> | null>;
  table: DataGridTable<TData>;
}

const showNoticeToast = ({ message, variant }: DataGridNotice) => {
  if (variant === "error") {
    toast.error(message);
  } else {
    toast.success(message);
  }
};

/** A view lists the data columns; the utility columns before the first one stay put. */
const getViewColumnIds = <TData extends RowData>(
  columns: readonly ColumnDef<DataGridFeatures, TData>[],
): ViewColumnIds => {
  const isData = (column: ColumnDef<DataGridFeatures, TData>) =>
    column.enableCellSelection !== false;
  const idsOf = (defs: readonly ColumnDef<DataGridFeatures, TData>[]) =>
    defs.flatMap((column) => (column.id === undefined ? [] : [column.id]));
  const firstData = columns.findIndex(isData);
  return {
    attributeIds: idsOf(columns.filter(isData)),
    leadingColumnIds: idsOf(firstData === -1 ? columns : columns.slice(0, firstData)),
  };
};

/**
 * Creates a data grid: a TanStack table with the grid features plus the focus, keyboard and
 * pointer behavior. Spread the result into `<DataGrid {...grid} />`. Pass a saved `view` (with
 * `onViewChange`) for the layout it persists, and `manualSorting` when the server sorts.
 */
export const useDataGrid = <TData extends RowData>({
  columns,
  data,
  onViewChange,
  state,
  view,
  ...props
}: UseDataGridProps<TData>): UseDataGridReturn<TData> => {
  const dataGridRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const footerRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<Table<DataGridFeatures, TData>>(null);
  const rowVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const columnVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const pendingFocusRef = React.useRef<PendingFocus | null>(null);

  const getFocusedCell = React.useCallback(
    () => getFocusedCellPosition(tableRef.current?.atoms.cellSelection.get() ?? []),
    [],
  );

  const getColumnIds = React.useCallback(
    () => (tableRef.current ? getDisplayColumns(tableRef.current).map((column) => column.id) : []),
    [],
  );

  const getIsDataColumnId = React.useCallback(
    (columnId: string) => getIsDataColumn(tableRef.current?.getAllFlatColumnsById()[columnId]),
    [],
  );

  const getNavigableColumnIds = React.useCallback(
    () => (tableRef.current ? getDataColumnIds(tableRef.current) : []),
    [],
  );

  const revealCell = React.useCallback(
    (cell: CellPosition, { shouldFocus, shouldScroll }: RevealCellOptions) => {
      const table = tableRef.current;
      const container = dataGridRef.current;
      const rowIndex = table ? getRowIndexById(table, cell.rowId) : -1;
      if (!table || !container || rowIndex === -1) {
        return false;
      }
      if (shouldScroll) {
        rowVirtualizerRef.current?.scrollToIndex(rowIndex, { align: "auto" });
      }
      const cellElement = getCellElement(container, cell.rowId, cell.columnId);
      if (!cellElement) {
        // The column may be virtualized away; scroll it into the window and retry on mount.
        const centerIndex = table
          .getCenterVisibleLeafColumns()
          .findIndex((column) => column.id === cell.columnId);
        if (shouldScroll && centerIndex !== -1) {
          columnVirtualizerRef.current?.scrollToIndex(centerIndex, { align: "auto" });
        }
        return false;
      }
      if (shouldScroll) {
        scrollCellIntoView({
          container,
          table,
          targetCell: cellElement,
          viewportOffset: VIEWPORT_OFFSET,
        });
      }
      if (shouldFocus) {
        getCellFocusTarget(cellElement).focus({ preventScroll: true });
      }
      return true;
    },
    [],
  );

  const focusCellElement = React.useCallback(
    (cell: CellPosition, shouldScroll = true) => {
      if (revealCell(cell, { shouldFocus: true, shouldScroll })) {
        pendingFocusRef.current = null;
        return;
      }
      // Keeps keyboard handling on the grid until the cell mounts.
      pendingFocusRef.current = { cell, shouldScroll };
      const container = dataGridRef.current;
      if (container && document.activeElement !== container) {
        container.focus({ preventScroll: true });
      }
    },
    [revealCell],
  );

  // Finishes a focus request whose cell wasn't rendered yet (virtualized): the viewport runs it
  // after every render, once the cell may have mounted. A request focus has moved on from (or
  // left the grid) is dropped.
  const completePendingFocus = React.useCallback(() => {
    const pending = pendingFocusRef.current;
    if (!pending) {
      return;
    }
    const isStale =
      !getIsSameCell(getFocusedCell(), pending.cell) ||
      Boolean(tableRef.current?.getEditSession()) ||
      !dataGridRef.current?.contains(document.activeElement);
    if (
      isStale ||
      revealCell(pending.cell, { shouldFocus: true, shouldScroll: pending.shouldScroll })
    ) {
      pendingFocusRef.current = null;
    }
  }, [getFocusedCell, revealCell]);

  const focusCell = React.useCallback(
    (rowId: string, columnId: string) => {
      tableRef.current?.select({ cell: { columnId, rowId }, type: "focus" });
      focusCellElement({ columnId, rowId });
    },
    [focusCellElement],
  );

  const controller = React.useMemo<DataGridController<TData>>(
    () => ({
      blurCell: () => {
        const table = tableRef.current;
        if (table?.getEditSession() && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        // Commits an edit still open (the selection guard); checked rows stay.
        table?.select({ cell: null, type: "focus" });
      },
      dataGridRef,
      focusCell,
      focusCellElement,
      footerRef,
      getColumnIds,
      getFocusedCell,
      getIsDataColumnId,
      getNavigableColumnIds,
      getRowIdAt: (rowIndex) => tableRef.current?.getRowModel().rows[rowIndex]?.id,
      getRowIndex: (rowId) => (tableRef.current ? getRowIndexById(tableRef.current, rowId) : -1),
      headerRef,
      revealCell,
      rowVirtualizerRef,
      selectRange: (anchor, focus) => {
        tableRef.current?.select({ anchor, focus, type: "range" });
      },
      skipDataGridTabStop: () => {
        const container = dataGridRef.current;
        if (container) {
          container.tabIndex = -1;
          requestAnimationFrame(() => {
            container.tabIndex = 0;
          });
        }
      },
      tableRef,
    }),
    [
      focusCell,
      focusCellElement,
      getColumnIds,
      getFocusedCell,
      getIsDataColumnId,
      getNavigableColumnIds,
      revealCell,
    ],
  );

  // The select column is a utility column: out of cell selection and keyboard reordering.
  const tableColumns = React.useMemo(
    () =>
      columns.map((column): ColumnDef<DataGridFeatures, TData> =>
        column.id === SELECT_COLUMN_ID
          ? {
              ...column,
              enableCellSelection: column.enableCellSelection ?? false,
              enableOrdering: column.enableOrdering ?? false,
            }
          : column,
      ),
    [columns],
  );

  const defaultColumn = React.useMemo<Partial<ColumnDef<DataGridFeatures, TData>>>(
    () => ({
      cell: renderDefaultCell,
      header: renderDefaultHeader,
      maxSize: MAX_COLUMN_SIZE,
      minSize: MIN_COLUMN_SIZE,
    }),
    [],
  );

  const viewColumnIds = React.useMemo(() => getViewColumnIds(tableColumns), [tableColumns]);
  const viewColumns = view?.columns;
  const viewRowHeight = view?.rowHeight;
  const viewSorts = view?.sorts;
  // Keyed on the view's parts: a slice whose identity changes every render re-renders the grid.
  const viewState = React.useMemo(
    () =>
      viewColumns && viewRowHeight && viewSorts
        ? getViewState(
            { columns: viewColumns, rowHeight: viewRowHeight, sorts: viewSorts },
            viewColumnIds,
          )
        : null,
    [viewColumnIds, viewColumns, viewRowHeight, viewSorts],
  );
  // Only with a view: an `on*Change` left undefined would replace the grid's own state updater.
  const viewHandlers =
    viewState && onViewChange ? getViewHandlers(onViewChange, viewColumnIds) : null;

  const table = useTable<DataGridFeatures, TData, DataGridLayoutState>(
    {
      ...props,
      ...viewHandlers,
      autoResetCellSelection: false,
      columnResizeMode: "onChange",
      columns: tableColumns,
      data,
      defaultColumn,
      features: dataGridFeatures,
      onCellFocus: (cell) => focusCellElement(cell),
      onNotice: showNoticeToast,
      state: { ...state, ...viewState },
    },
    selectGridLayoutState,
  );

  useIsoLayoutEffect(() => {
    tableRef.current = table;
  });

  // An edit whose record or field is gone ends unsaved, and focus on a column no longer shown
  // drops (an edit there ends saved, through the selection guard), or the grid's keys would wait
  // on a cell that no longer renders. A hide can come from the consumer's controlled state as well
  // as the grid's menu, and new `data`, `columns` or state re-render the grid shell, so a check
  // after each render sees them all.
  React.useEffect(() => {
    const cell = table.getEditSession()?.cell;
    if (
      cell &&
      (!table.getAllFlatColumnsById()[cell.columnId] ||
        !table.getCoreRowModel().rowsById[cell.rowId])
    ) {
      table.endEdit(CANCEL);
    }
    const { focus } = table.getSelection();
    if (focus && !table.getAllFlatColumnsById()[focus.columnId]?.getIsVisible()) {
      table.select({ cell: null, type: "focus" });
    }
  });

  useDataGridKeyboard(controller);
  useDataGridFocus(controller);
  useDataGridDragSelection(controller);
  useDataGridOutsideClick(controller);
  const bodyHandlers = useDataGridBodyHandlers(controller);

  const isHydrated = useIsHydrated();
  const isFirefox = isHydrated && navigator.userAgent.includes("Firefox");
  const { columnPinning } = table.state;
  // Firefox mis-paints sticky pinned cells inside a `contain: strict` body.
  const adjustLayout =
    isFirefox && (columnPinning.start.length > 0 || columnPinning.end.length > 0);

  const dataGridBodyProps = React.useMemo(
    () => ({
      ...bodyHandlers,
      style: { contain: adjustLayout ? "layout paint" : "strict" } satisfies React.CSSProperties,
    }),
    [adjustLayout, bodyHandlers],
  );

  const columnSizeVars: Record<string, number> = {};
  for (const header of table.getFlatHeaders()) {
    columnSizeVars[`--header-${header.id}-size`] = header.getSize();
    columnSizeVars[`--col-${header.column.id}-size`] = header.column.getSize();
  }

  return {
    adjustLayout,
    columnSizeVars,
    columnVirtualizerRef,
    completePendingFocus,
    dataGridBodyProps,
    dataGridRef,
    footerRef,
    headerRef,
    rowVirtualizerRef,
    table,
  };
};
