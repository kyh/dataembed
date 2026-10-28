import { useIsHydrated } from "@base-ui/utils/hydration";
import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import { functionalUpdate, makeStateUpdater, useTable } from "@tanstack/react-table";
import type {
  CellSelectionState,
  ColumnDef,
  ColumnVisibilityState,
  ReactTable,
  RowData,
  RowSelectionState,
  Table,
  TableOptions,
  TableState,
  Updater,
} from "@tanstack/react-table";
import type { Virtualizer } from "@tanstack/react-virtual";
import * as React from "react";

import { useDirection } from "@repo/ui/components/direction";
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
import { dataGridFeatures } from "../lib/data-grid-features";
import type { DataGridFeatures } from "../lib/data-grid-features";
import { getCellRange, getFocusedCellPosition, getIsSameCell } from "../lib/data-grid-layout";
import type { CellPosition, DataGridNotice, Direction } from "../lib/data-grid-types";
import type {
  DataGridController,
  PendingFocus,
  RevealCellOptions,
  RowAddHandler,
  RowAddResult,
  RowAddTrigger,
} from "./data-grid-controller";
import { useDataGridFocus } from "./use-data-grid-focus";
import { useDataGridKeyboard } from "./use-data-grid-keyboard";
import {
  useDataGridBodyHandlers,
  useDataGridDragSelection,
  useDataGridOutsideClick,
} from "./use-data-grid-pointer";

const OVERSCAN = 6;
const VIEWPORT_OFFSET = 1;
const MIN_COLUMN_SIZE = 60;
const MAX_COLUMN_SIZE = 800;

/** The state slices whose changes re-render the grid shell (everything else is per row/cell). */
const selectGridLayoutState = (state: TableState<DataGridFeatures>) => ({
  columnOrder: state.columnOrder,
  columnPinning: state.columnPinning,
  columnSizing: state.columnSizing,
  columnVisibility: state.columnVisibility,
  rowHeight: state.rowHeight,
  sorting: state.sorting,
});

export interface UseDataGridProps<TData extends RowData> extends Omit<
  TableOptions<DataGridFeatures, TData>,
  "features" | "getRowId"
> {
  /** Focus a cell once rows load: the first data cell, or the given row and/or column. */
  autoFocus?: boolean | Partial<CellPosition>;
  /**
   * The row's stable id (e.g. the record id). Edits, selection, focus and undo are keyed by
   * it, so it must survive server-side sorting and refetches.
   */
  getRowId: (row: TData, index: number) => string;
  /**
   * Adds one row (the footer's "Add row", Shift+Enter, paste overflow). Return the new row's
   * id (and optionally a column) to focus it once it is in `data`; `null` keeps focus put.
   * Paste overflow (`reason: "paste"`, unless `onRowsAdd` is set) fills the rows below the
   * focused one, so add those after the last loaded row.
   */
  onRowAdd?: RowAddHandler;
  /** Rows rendered beyond the viewport. */
  overscan?: number;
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
  dir: Direction;
  footerRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  onRowAdd?: (
    event?: React.KeyboardEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
  ) => Promise<void>;
  overscan: number;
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

/** Row runs of a row selection, as cell ranges spanning the data columns. */
const getRowSelectionRanges = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  rowSelection: RowSelectionState,
  dataColumnIds: string[],
): CellSelectionState => {
  const [firstColumnId] = dataColumnIds;
  const lastColumnId = dataColumnIds.at(-1);
  if (!firstColumnId || !lastColumnId) {
    return [];
  }
  const { rows } = table.getRowModel();
  const ranges: CellSelectionState = [];
  let runStartRowId: string | null = null;
  for (let rowIndex = 0; rowIndex <= rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    const isSelected = row ? Boolean(rowSelection[row.id]) : false;
    if (isSelected && row && runStartRowId === null) {
      runStartRowId = row.id;
    } else if (!isSelected && runStartRowId !== null) {
      ranges.push({
        anchorColumnId: firstColumnId,
        anchorRowId: runStartRowId,
        focusColumnId: lastColumnId,
        focusRowId: rows[rowIndex - 1]?.id ?? runStartRowId,
      });
      runStartRowId = null;
    }
  }
  return ranges;
};

/**
 * Creates a data grid: a TanStack table with the grid features plus the focus, keyboard and
 * pointer behavior. Spread the result into `<DataGrid {...grid} />`. Pass controlled state
 * (`state` + `on*Change`) for anything a saved view persists, and `manualSorting` when the
 * server sorts.
 */
export const useDataGrid = <TData extends RowData>({
  autoFocus,
  columns,
  data,
  dir: dirProp,
  onRowAdd: onRowAddProp,
  overscan = OVERSCAN,
  ...props
}: UseDataGridProps<TData>): UseDataGridReturn<TData> => {
  const contextDir = useDirection();
  const dir = dirProp ?? contextDir;
  const dataGridRef = React.useRef<HTMLDivElement>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const footerRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<Table<DataGridFeatures, TData>>(null);
  const rowVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const columnVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const pendingFocusRef = React.useRef<PendingFocus | null>(null);
  const propsRef = useValueAsRef(props);
  const onRowAddRef = useValueAsRef(onRowAddProp);
  const canAddRow = Boolean(onRowAddProp);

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
          isRtl: dir === "rtl",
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
    [dir],
  );

  const focusCellElement = React.useCallback(
    (cell: CellPosition, shouldScroll = true) => {
      if (tableRef.current?.getSearchOpen()) {
        return;
      }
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
      Boolean(tableRef.current?.getEditingCell()) ||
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
      tableRef.current?.setFocusedCell(rowId, columnId);
      tableRef.current?.setEditingCell(null);
      focusCellElement({ columnId, rowId });
    },
    [focusCellElement],
  );

  const addRow = React.useCallback(
    async (trigger: RowAddTrigger, getColumnId?: (result: RowAddResult) => string | undefined) => {
      const handler = onRowAddRef.current;
      if (!handler || tableRef.current?.getIsReadOnly()) {
        return;
      }
      let isCanceled = false;
      let result: RowAddResult | null = null;
      try {
        result = await handler({
          ...trigger,
          cancel: () => {
            isCanceled = true;
          },
        });
      } catch {
        // The handler reports its own errors; the grid just keeps focus where it was.
        return;
      }
      const columnId = result && !isCanceled ? getColumnId?.(result) : undefined;
      if (result && columnId) {
        tableRef.current?.clearSelection();
        focusCell(result.rowId, columnId);
      }
    },
    [focusCell, onRowAddRef],
  );

  const controller = React.useMemo<DataGridController<TData>>(
    () => ({
      addRow,
      blurCell: () => {
        const table = tableRef.current;
        if (table?.getEditingCell() && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        table?.resetCellSelection(true);
        table?.setEditingCell(null);
      },
      canAddRow,
      columnVirtualizerRef,
      dataGridRef,
      dir,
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
      selectRange: (start, end) => {
        tableRef.current?.selectCellRange(getCellRange(start, end));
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
      startEditing: (rowId, columnId) => {
        const row = tableRef.current?.getCoreRowModel().rowsById[rowId];
        row?.getAllCellsByColumnId()[columnId]?.startEditing();
      },
      tableRef,
    }),
    [
      addRow,
      canAddRow,
      dir,
      focusCell,
      focusCellElement,
      getColumnIds,
      getFocusedCell,
      getIsDataColumnId,
      getNavigableColumnIds,
      revealCell,
    ],
  );

  const onColumnVisibilityChange = React.useCallback(
    (updater: Updater<ColumnVisibilityState>) => {
      const table = tableRef.current;
      if (!table) {
        return;
      }
      makeStateUpdater("columnVisibility", table)(updater);
      const focusedColumnId = getFocusedCell()?.columnId;
      if (focusedColumnId && table.atoms.columnVisibility.get()[focusedColumnId] === false) {
        table.resetCellSelection(true);
        table.setEditingCell(null);
      }
      propsRef.current.onColumnVisibilityChange?.(updater);
    },
    [getFocusedCell, propsRef],
  );

  const onRowSelectionChange = React.useCallback(
    (updater: Updater<RowSelectionState>) => {
      const table = tableRef.current;
      if (!table) {
        return;
      }
      const rowSelection = functionalUpdate(updater, table.atoms.rowSelection.get());
      const ranges = getRowSelectionRanges(table, rowSelection, getNavigableColumnIds());
      const focusedCell = getFocusedCell();
      // The focused cell stays the active range so selecting rows doesn't move focus.
      if (focusedCell) {
        ranges.push(getCellRange(focusedCell));
      }
      makeStateUpdater("rowSelection", table)(rowSelection);
      table.setCellSelection(ranges);
      if (!focusedCell || getIsDataColumnId(focusedCell.columnId)) {
        table.setEditingCell(null);
      }
      propsRef.current.onRowSelectionChange?.(updater);
    },
    [getFocusedCell, getIsDataColumnId, getNavigableColumnIds, propsRef],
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

  const table = useTable<DataGridFeatures, TData, DataGridLayoutState>(
    {
      ...props,
      autoResetCellSelection: false,
      columnResizeDirection: dir,
      columnResizeMode: "onChange",
      columns: tableColumns,
      data,
      defaultColumn,
      dir,
      features: dataGridFeatures,
      onCellFocus: (cell) => focusCellElement(cell),
      onColumnVisibilityChange,
      onNotice: (notice) => (propsRef.current.onNotice ?? showNoticeToast)(notice),
      onRowSelectionChange,
      onRowsAdd:
        props.onRowsAdd ??
        (canAddRow
          ? async (count) => {
              for (let index = 0; index < count; index += 1) {
                await addRow({ reason: "paste" });
              }
            }
          : undefined),
    },
    selectGridLayoutState,
  );

  useIsoLayoutEffect(() => {
    tableRef.current = table;
  });

  useDataGridKeyboard(controller);
  useDataGridFocus(controller, autoFocus, data.length);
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

  const onRowAdd = React.useCallback(
    (event?: React.KeyboardEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) =>
      addRow(
        { event, reason: "add-row-press" },
        (result) => result.columnId ?? getNavigableColumnIds()[0],
      ),
    [addRow, getNavigableColumnIds],
  );

  return {
    adjustLayout,
    columnSizeVars,
    columnVirtualizerRef,
    completePendingFocus,
    dataGridBodyProps,
    dataGridRef,
    dir,
    footerRef,
    headerRef,
    onRowAdd: canAddRow ? onRowAdd : undefined,
    overscan,
    rowVirtualizerRef,
    table,
  };
};
