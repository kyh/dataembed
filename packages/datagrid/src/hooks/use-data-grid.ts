import { useIsHydrated } from "@base-ui/utils/hydration";
import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { toast } from "@repo/ui/lib/toast";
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

import {
  getRowIndexById,
  renderDefaultCell,
  renderDefaultHeader,
} from "../lib/data-grid-columns.ts";
import { getCellElement, getCellFocusTarget, scrollCellIntoView } from "../lib/data-grid-dom.ts";
import { CANCEL } from "../lib/data-grid-edit.ts";
import { dataGridFeatures } from "../lib/data-grid-features.ts";
import type { DataGridFeatures } from "../lib/data-grid-features.ts";
import { getIsSameCell } from "../lib/data-grid-layout.ts";
import type { CellPosition, DataGridNotice } from "../lib/data-grid-types.ts";
import { getViewHandlers, getViewState } from "../lib/view-layout.ts";
import type { GridView, ViewHandlers } from "../lib/view-layout.ts";
import type {
  DataGridController,
  PendingFocus,
  RevealCellOptions,
} from "./data-grid-controller.ts";
import { useDataGridFocus } from "./use-data-grid-focus.ts";
import { useDataGridKeyboard } from "./use-data-grid-keyboard.ts";
import {
  useDataGridBodyHandlers,
  useDataGridDragSelection,
  useDataGridOutsideClick,
} from "./use-data-grid-pointer.ts";

const VIEWPORT_OFFSET = 1;
const MIN_COLUMN_SIZE = 60;
const MAX_COLUMN_SIZE = 800;

const selectGridLayoutState = (state: TableState<DataGridFeatures>) => ({
  columnOrder: state.columnOrder,
  columnPinning: state.columnPinning,
  columnSizing: state.columnSizing,
  columnVisibility: state.columnVisibility,
  rowAdd: state.rowAdd,
  rowHeight: state.rowHeight,
  sorting: state.sorting,
});

export interface UseDataGridProps<TData extends RowData> extends Omit<
  TableOptions<DataGridFeatures, TData>,
  | "autoResetCellSelection"
  | "features"
  | "getRowId"
  | "onAnchorRowIdChange"
  | "onCellFocus"
  | "onCellSelectionChange"
  | "onNotice"
  | "onPasteChange"
  | "onPendingCutChange"
  | "onRowAddChange"
  | "onRowSelectionChange"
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

const getViewColumnIds = <TData extends RowData>(
  columns: readonly ColumnDef<DataGridFeatures, TData>[],
) => {
  const isData = (column: ColumnDef<DataGridFeatures, TData>) =>
    column.enableCellSelection !== false;

  const idsOf = (defs: readonly ColumnDef<DataGridFeatures, TData>[]) =>
    defs.flatMap((column) => (column.id === undefined ? [] : [column.id]));

  const firstData = columns.findIndex(isData);

  return {
    fieldIds: idsOf(columns.filter(isData)),
    leadingColumnIds: idsOf(firstData === -1 ? columns : columns.slice(0, firstData)),
  };
};

/**
 * Creates a data grid: a TanStack table with the grid features plus the focus, keyboard and
 * pointer behavior. Spread the result into `<DataGrid {...grid} />`. Pass a saved `view` (with
 * `onViewChange`) for the layout it persists. The grid never sorts locally: the caller's query
 * applies the view's sorts. The grid owns its selection (`table.getSelection()`,
 * `table.select()`), its one row add (`table.getRowAddStatus()`, `table.addRow()`), and its
 * pending cut and paste (`table.pasteCells()`, `table.confirmPaste()`, `table.cancelCut()`).
 */
export const useDataGrid = <TData extends RowData>({
  columns,
  data,
  onViewChange,
  view,
  ...props
}: UseDataGridProps<TData>) => {
  const dataGridRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const footerRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<Table<DataGridFeatures, TData>>(null);
  const rowVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const columnVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const pendingFocusRef = React.useRef<PendingFocus | null>(null);

  const getTable = React.useCallback(() => {
    if (!tableRef.current) {
      throw new Error("useDataGrid: the table was read before the grid's first commit");
    }

    return tableRef.current;
  }, []);

  const revealCell = React.useCallback(
    (cell: CellPosition, { shouldFocus, shouldScroll }: RevealCellOptions) => {
      const table = getTable();
      const container = dataGridRef.current;
      const rowIndex = getRowIndexById(table, cell.rowId);

      if (!container || rowIndex === -1) {
        return false;
      }

      if (shouldScroll) {
        rowVirtualizerRef.current?.scrollToIndex(rowIndex, { align: "auto" });
      }

      const cellElement = getCellElement(container, cell.rowId, cell.columnId);

      if (!cellElement) {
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
    [getTable],
  );

  const focusCellElement = React.useCallback(
    (cell: CellPosition, shouldScroll = true) => {
      if (revealCell(cell, { shouldFocus: true, shouldScroll })) {
        pendingFocusRef.current = null;

        return;
      }

      pendingFocusRef.current = { cell, shouldScroll };
      const container = dataGridRef.current;

      if (container && document.activeElement !== container) {
        container.focus({ preventScroll: true });
      }
    },
    [revealCell],
  );

  const completePendingFocus = React.useCallback(() => {
    const pending = pendingFocusRef.current;

    if (!pending) {
      return;
    }

    const table = getTable();

    const isStale =
      !getIsSameCell(table.getSelection().focus, pending.cell) ||
      Boolean(table.getEditSession()) ||
      dataGridRef.current?.contains(document.activeElement) !== true;

    if (
      isStale ||
      revealCell(pending.cell, { shouldFocus: true, shouldScroll: pending.shouldScroll })
    ) {
      pendingFocusRef.current = null;
    }
  }, [getTable, revealCell]);

  const focusCell = React.useCallback(
    (rowId: string, columnId: string) => {
      getTable().select({ cell: { columnId, rowId }, type: "focus" });
      focusCellElement({ columnId, rowId });
    },
    [focusCellElement, getTable],
  );

  const controller = React.useMemo<DataGridController<TData>>(
    () => ({
      blurCell: () => {
        const table = getTable();

        if (table.getEditSession() && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }

        table.select({ cell: null, type: "focus" });
      },
      dataGridRef,
      focusCell,
      focusCellElement,
      footerRef,
      getTable,
      headerRef,
      revealCell,
      rowVirtualizerRef,
      skipDataGridTabStop: () => {
        const container = dataGridRef.current;

        if (container) {
          container.tabIndex = -1;
          requestAnimationFrame(() => {
            container.tabIndex = 0;
          });
        }
      },
    }),
    [focusCell, focusCellElement, getTable, revealCell],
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

  const viewColumnIds = React.useMemo(() => getViewColumnIds(columns), [columns]);
  const viewColumns = view?.columns;
  const viewRowHeight = view?.rowHeight;
  const viewSorts = view?.sorts;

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

  const viewHandlers =
    viewState && onViewChange ? getViewHandlers(onViewChange, viewColumnIds) : null;

  const table = useTable<DataGridFeatures, TData, DataGridLayoutState>(
    {
      ...props,
      ...viewHandlers,
      autoResetCellSelection: false,
      columnResizeMode: "onChange",
      columns,
      data,
      defaultColumn,
      features: dataGridFeatures,
      onCellFocus: (cell) => {
        focusCellElement(cell);
      },
      onNotice: showNoticeToast,
      state: { ...viewState },
    },
    selectGridLayoutState,
  );

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- a ref kept on this render's table for the listeners and callbacks that outlive it, written after commit as React requires of a ref
  useIsoLayoutEffect(() => {
    tableRef.current = table;
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the table's own store (TanStack Table's, no React state): an edit or focus on a cell this render no longer has ends there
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

    if (focus && table.getAllFlatColumnsById()[focus.columnId]?.getIsVisible() !== true) {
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

  const adjustLayout =
    isFirefox && (columnPinning.start.length > 0 || columnPinning.end.length > 0);

  const dataGridBodyProps = React.useMemo(
    () => ({
      ...bodyHandlers,
      style: { contain: adjustLayout ? "layout paint" : "strict" } satisfies React.CSSProperties,
    }),
    [adjustLayout, bodyHandlers],
  );

  return {
    adjustLayout,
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
