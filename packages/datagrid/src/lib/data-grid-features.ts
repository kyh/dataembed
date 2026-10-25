import type { JsonValue } from "@repo/contract/crm/value-schema";
import {
  assignPrototypeAPIs,
  assignTableAPIs,
  cellSelectionFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createSortedRowModel,
  makeStateUpdater,
  metaHelper,
  rowSelectionFeature,
  rowSortingFeature,
  setStateSlice,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
} from "@tanstack/react-table";
import type {
  Cell,
  CellData,
  Column,
  OnChangeFn,
  Row,
  RowData,
  Table,
  TableFeature,
  TableFeatures,
  Updater,
} from "@tanstack/react-table";

import {
  getDisplayColumns,
  getHasCustomCell,
  getIsDataColumn,
  getRowCellValue,
  getRowIndexById,
} from "./data-grid-columns";
import {
  getCellKey,
  getFocusedCellPosition,
  getHasCellRangeSelection,
  getLineCount,
  getRowHeightValue,
  getTabTargetCell,
} from "./data-grid-layout";
import type {
  CellChange,
  CellHistoryState,
  CellPosition,
  CellUpdate,
  ContextMenuState,
  DataGridColumnMeta,
  DataGridNotice,
  Direction,
  NavigationDirection,
  PasteDialogState,
  RowHeightValue,
} from "./data-grid-types";
import {
  getEmptyCellValue,
  getIsSameJsonValue,
  getTextCellValue,
  parsePastedCellValue,
  parseTsv,
  quoteTsvField,
  serializeCellValue,
  toJsonValue,
} from "./data-grid-values";

/**
 * The data grid as TanStack Table v9 features. All grid state (focus, editing, clipboard,
 * search, undo history, …) lives in each table instance's atoms, so grids never share state.
 *
 * Writes go through one path: `table.updateCells(updates)` → `options.onCellsUpdate(updates)`,
 * keyed by row id. The grid never mutates `data`; the caller persists the updates and feeds the
 * new rows back (optimistically, for a snappy grid).
 */

const DEFAULT_ROW_HEIGHT: RowHeightValue = "short";
const DEFAULT_MAX_HISTORY = 100;
const DEFAULT_PAGE_SIZE = 10;
const HORIZONTAL_PAGE_SIZE = 5;
const ROWS_ADD_POLL_INTERVAL_MS = 100;
const ROWS_ADD_POLL_ATTEMPTS = 50;
const DEFAULT_PASTE_DIALOG: PasteDialogState = { clipboardText: "", open: false, rowsNeeded: 0 };
const DEFAULT_CONTEXT_MENU: ContextMenuState = { open: false, x: 0, y: 0 };
const EMPTY_HISTORY: CellHistoryState = { redo: [], undo: [] };

interface StopEditingOptions {
  direction?: NavigationDirection;
  moveToNextRow?: boolean;
}

interface NavigateOptions {
  extend?: boolean;
  pageSize?: number;
}

interface PasteCellsOptions {
  expandRows?: boolean;
}

interface TableState_DataGridRowHeight {
  rowHeight: RowHeightValue;
}

interface TableOptions_DataGridRowHeight {
  onRowHeightChange?: OnChangeFn<RowHeightValue>;
}

interface Table_DataGridRowHeight {
  getRowHeight: () => RowHeightValue;
  getRowLineCount: () => number;
  getRowSize: () => number;
  resetRowHeight: (defaultState?: boolean) => void;
  setRowHeight: (updater: Updater<RowHeightValue>) => void;
}

interface TableState_DataGridCellEditing {
  editingCell: CellPosition | null;
}

interface TableOptions_DataGridCellEditing {
  /** Set to `false` to make every cell read-only while keeping selection and copy. */
  enableCellEditing?: boolean;
  onEditingCellChange?: OnChangeFn<CellPosition | null>;
}

interface ColumnDef_DataGridCellEditing {
  /**
   * Core cells are editable unless this is `false`. Custom cells (`columnDef.cell`) are
   * read-only unless this is `true`; an editable custom cell renders its own editor while
   * `cell.getIsEditing()` and writes with `cell.setValue()`.
   */
  enableCellEditing?: boolean;
}

interface Table_DataGridCellEditing {
  getEditingCell: () => CellPosition | null;
  resetEditingCell: (defaultState?: boolean) => void;
  setEditingCell: (updater: Updater<CellPosition | null>) => void;
  stopEditing: (options?: StopEditingOptions) => void;
}

interface Column_DataGridCellEditing {
  getCanEdit: () => boolean;
}

interface Cell_DataGridCellEditing {
  getCanEdit: () => boolean;
  getIsEditing: () => boolean;
  startEditing: () => void;
}

interface ColumnDef_DataGridColumnOrdering {
  /** Set to `false` to keep a column out of keyboard reordering. */
  enableOrdering?: boolean;
}

interface Column_DataGridColumnOrdering {
  getCanOrder: () => boolean;
}

interface TableState_DataGridData {
  cellHistory: CellHistoryState;
}

interface TableOptions_DataGridData<TData extends RowData> {
  /** Undo/redo of cell edits (Ctrl+Z / Ctrl+Shift+Z). Defaults to `true`. */
  enableUndoRedo?: boolean;
  /** Undo steps kept per grid. Defaults to 100. */
  maxUndoHistory?: number;
  /**
   * Persists cell writes: single edits, paste, fill, clear, cut and undo/redo, keyed by row id.
   * Without it the grid is read-only.
   */
  onCellsUpdate?: (updates: CellUpdate[]) => void;
  onCellHistoryChange?: OnChangeFn<CellHistoryState>;
  /** Deletes rows (Ctrl+Backspace, context menu). Omit to disable row deletion. */
  onRowsDelete?: (rowIds: string[], rows: TData[]) => Promise<void> | void;
  /** Status messages (copy, paste, undo, …). Defaults to a sonner toast. */
  onNotice?: (notice: DataGridNotice) => void;
  /** Read-only grid: selection, copy and search still work. */
  readOnly?: boolean;
}

interface Table_DataGridData {
  clearCells: (cells: CellPosition[]) => void;
  clearHistory: () => void;
  deleteRows: (rowIds: string[]) => Promise<void>;
  getCanRedo: () => boolean;
  getCanUndo: () => boolean;
  getIsReadOnly: () => boolean;
  notify: (notice: DataGridNotice) => void;
  redo: () => void;
  undo: () => void;
  /** Writes cells through `onCellsUpdate`; returns the updates that were accepted. */
  updateCells: (updates: CellUpdate | CellUpdate[]) => CellUpdate[];
}

interface Cell_DataGridData {
  clearValue: () => void;
  setValue: (value: JsonValue) => void;
}

interface TableState_DataGridNavigation {
  focusedHeaderColumnId: string | null;
}

interface TableOptions_DataGridNavigation {
  dir?: Direction;
  onCellFocus?: (cell: CellPosition) => void;
  onCellScroll?: (cell: CellPosition) => void;
  onFocusedHeaderColumnIdChange?: OnChangeFn<string | null>;
}

interface Table_DataGridNavigation {
  getFocusedHeaderColumnId: () => string | null;
  getNavigationTarget: (
    from: CellPosition,
    direction: NavigationDirection,
    options?: NavigateOptions,
  ) => CellPosition | null;
  navigate: (direction: NavigationDirection, options?: NavigateOptions) => CellPosition | null;
  scrollToCell: (rowId: string, columnId: string) => void;
  setFocusedHeaderColumnId: (updater: Updater<string | null>) => void;
}

interface TableState_DataGridClipboard {
  cutCellGrid: (CellPosition | null)[][];
  pasteDialog: PasteDialogState;
}

interface TableOptions_DataGridClipboard {
  /** Paste from the clipboard with Ctrl+V. */
  enablePaste?: boolean;
  onCutCellGridChange?: OnChangeFn<(CellPosition | null)[][]>;
  onPasteDialogChange?: OnChangeFn<PasteDialogState>;
  /** Adds `count` empty rows when a paste needs more rows than exist. */
  onRowsAdd?: (count: number) => Promise<void> | void;
}

interface Table_DataGridClipboard {
  copySelectedCells: () => Promise<void>;
  cutSelectedCells: () => Promise<void>;
  getCutCellGrid: () => (CellPosition | null)[][];
  getPasteDialog: () => PasteDialogState;
  getSelectedCells: () => CellPosition[];
  pasteCells: (options?: PasteCellsOptions) => Promise<void>;
  resetCutCellGrid: (defaultState?: boolean) => void;
  resetPasteDialog: (defaultState?: boolean) => void;
  setCutCellGrid: (updater: Updater<(CellPosition | null)[][]>) => void;
  setPasteDialog: (updater: Updater<PasteDialogState>) => void;
}

interface TableState_DataGridSearch {
  searchMatchIndex: number;
  searchOpen: boolean;
  searchQuery: string;
}

interface TableOptions_DataGridSearch {
  /** In-grid find (Ctrl+F) over the loaded rows. */
  enableSearch?: boolean;
  onSearchMatchIndexChange?: OnChangeFn<number>;
  onSearchOpenChange?: OnChangeFn<boolean>;
  onSearchQueryChange?: OnChangeFn<string>;
}

interface Table_DataGridSearch {
  closeSearch: () => void;
  getActiveSearchMatch: () => CellPosition | null;
  getSearchMatchIndex: () => number;
  getSearchMatches: () => CellPosition[];
  getSearchMatchesByRowId: () => Map<string, Set<string>>;
  getSearchOpen: () => boolean;
  getSearchQuery: () => string;
  goToNextSearchMatch: () => void;
  goToPrevSearchMatch: () => void;
  openSearch: () => void;
  setSearchQuery: (query: string) => void;
}

interface Cell_DataGridSearch {
  getIsActiveSearchMatch: () => boolean;
  getIsSearchMatch: () => boolean;
}

interface TableState_DataGridSelection {
  cellDragAnchor: CellPosition | null;
  contextMenu: ContextMenuState;
}

interface TableOptions_DataGridSelection {
  enableColumnSelection?: boolean;
  enableSingleCellSelection?: boolean;
  onCellDragAnchorChange?: OnChangeFn<CellPosition | null>;
  onContextMenuChange?: OnChangeFn<ContextMenuState>;
}

interface Table_DataGridSelection {
  clearRowSelection: () => void;
  clearSelection: () => void;
  closeContextMenu: () => void;
  endCellDrag: () => void;
  extendCellSelectionTo: (cell: CellPosition) => void;
  getCellDragAnchor: () => CellPosition | null;
  getContextMenu: () => ContextMenuState;
  getHasCellRangeSelection: () => boolean;
  getHasRowSelection: () => boolean;
  getIsCellSelected: (rowId: string, columnId: string) => boolean;
  getSelectedRangeCellCount: () => number;
  openContextMenu: (position: { x: number; y: number }) => void;
  selectAllDataCells: () => void;
  selectColumnCells: (columnId: string) => void;
  startCellDrag: (cell: CellPosition) => void;
}

declare module "@tanstack/react-table" {
  interface Plugins {
    dataGridCellEditingFeature: TableFeature;
    dataGridClipboardFeature: TableFeature;
    dataGridColumnOrderingFeature: TableFeature;
    dataGridDataFeature: TableFeature;
    dataGridNavigationFeature: TableFeature;
    dataGridRowHeightFeature: TableFeature;
    dataGridSearchFeature: TableFeature;
    dataGridSelectionFeature: TableFeature;
  }

  interface TableState_FeatureMap {
    dataGridCellEditingFeature: TableState_DataGridCellEditing;
    dataGridClipboardFeature: TableState_DataGridClipboard;
    dataGridDataFeature: TableState_DataGridData;
    dataGridNavigationFeature: TableState_DataGridNavigation;
    dataGridRowHeightFeature: TableState_DataGridRowHeight;
    dataGridSearchFeature: TableState_DataGridSearch;
    dataGridSelectionFeature: TableState_DataGridSelection;
  }

  interface TableOptions_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
  > {
    dataGridCellEditingFeature: TableOptions_DataGridCellEditing;
    dataGridClipboardFeature: TableOptions_DataGridClipboard;
    dataGridDataFeature: TableOptions_DataGridData<TData>;
    dataGridNavigationFeature: TableOptions_DataGridNavigation;
    dataGridRowHeightFeature: TableOptions_DataGridRowHeight;
    dataGridSearchFeature: TableOptions_DataGridSearch;
    dataGridSelectionFeature: TableOptions_DataGridSelection;
  }

  interface ColumnDef_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
    TValue extends CellData,
  > {
    dataGridCellEditingFeature: ColumnDef_DataGridCellEditing;
    dataGridColumnOrderingFeature: ColumnDef_DataGridColumnOrdering;
  }

  interface Table_FeatureMap<in out TFeatures extends TableFeatures, in out TData extends RowData> {
    dataGridCellEditingFeature: Table_DataGridCellEditing;
    dataGridClipboardFeature: Table_DataGridClipboard;
    dataGridDataFeature: Table_DataGridData;
    dataGridNavigationFeature: Table_DataGridNavigation;
    dataGridRowHeightFeature: Table_DataGridRowHeight;
    dataGridSearchFeature: Table_DataGridSearch;
    dataGridSelectionFeature: Table_DataGridSelection;
  }

  interface Column_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
  > {
    dataGridCellEditingFeature: Column_DataGridCellEditing;
    dataGridColumnOrderingFeature: Column_DataGridColumnOrdering;
  }

  interface Cell_FeatureMap {
    dataGridCellEditingFeature: Cell_DataGridCellEditing;
    dataGridDataFeature: Cell_DataGridData;
    dataGridSearchFeature: Cell_DataGridSearch;
  }
}

type DataGridTable = Table<DataGridFeatures, RowData>;
type DataGridColumn = Column<DataGridFeatures, RowData>;
type DataGridCell = Cell<DataGridFeatures, RowData>;
type DataGridRow = Row<DataGridFeatures, RowData>;

/** True when a table was built with `dataGridFeatures` (feature hooks see a generic table). */
const isDataGridTable = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
): table is DataGridTable & Table<TFeatures, TData> =>
  "dataGridDataFeature" in table.options.features;

const asDataGrid = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
): DataGridTable => {
  if (!isDataGridTable(table)) {
    throw new Error("Data grid features must be installed together through `dataGridFeatures`");
  }
  return table;
};

const pluralizeCells = (count: number) => `${count} cell${count === 1 ? "" : "s"}`;

const getIsTableReadOnly = (table: DataGridTable): boolean =>
  Boolean(table.options.readOnly) || !table.options.onCellsUpdate;

const getDataColumnIds = (table: DataGridTable): string[] =>
  getDisplayColumns(table)
    .filter(getIsDataColumn)
    .map((column) => column.id);

const getEmptyValueForColumn = (table: DataGridTable, columnId: string): JsonValue =>
  getEmptyCellValue(table.getAllFlatColumnsById()[columnId]?.columnDef.meta?.cell?.variant);

const getCanEditColumn = (column: DataGridColumn): boolean => {
  const { table } = column;
  if (getIsTableReadOnly(table) || table.options.enableCellEditing === false) {
    return false;
  }
  return getHasCustomCell(column)
    ? column.columnDef.enableCellEditing === true
    : column.columnDef.enableCellEditing !== false;
};

const getCanEditCell = (table: DataGridTable, columnId: string): boolean => {
  const column = table.getAllFlatColumnsById()[columnId];
  return column ? getCanEditColumn(column) : false;
};

// --- Row height -------------------------------------------------------------------------------

const dataGridRowHeightFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    const setRowHeight = (updater: Updater<RowHeightValue>) =>
      setStateSlice(instance, "rowHeight", updater);

    assignTableAPIs("dataGridRowHeightFeature", table, {
      table_getRowHeight: { fn: () => instance.atoms.rowHeight.get() },
      table_getRowLineCount: { fn: () => getLineCount(instance.atoms.rowHeight.get()) },
      table_getRowSize: { fn: () => getRowHeightValue(instance.atoms.rowHeight.get()) },
      table_resetRowHeight: {
        fn: (defaultState?: boolean) =>
          setRowHeight(
            defaultState
              ? DEFAULT_ROW_HEIGHT
              : (instance.initialState.rowHeight ?? DEFAULT_ROW_HEIGHT),
          ),
      },
      table_setRowHeight: { fn: setRowHeight },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridRowHeight = {
      onRowHeightChange: makeStateUpdater("rowHeight", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({ rowHeight: DEFAULT_ROW_HEIGHT, ...initialState }),
};

// --- Cell editing -----------------------------------------------------------------------------

const dataGridCellEditingFeature: TableFeature = {
  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridCellEditingFeature", prototype, table, {
      cell_getCanEdit: { fn: (cell: DataGridCell) => getCanEditColumn(cell.column) },
      cell_getIsEditing: {
        fn: (cell: DataGridCell) => {
          const editingCell = cell.table.atoms.editingCell.get();
          return editingCell?.rowId === cell.row.id && editingCell.columnId === cell.column.id;
        },
      },
      cell_startEditing: {
        fn: (cell: DataGridCell) => {
          if (!getCanEditColumn(cell.column)) {
            return;
          }
          cell.table.setFocusedCell(cell.row.id, cell.column.id);
          cell.table.setEditingCell({ columnId: cell.column.id, rowId: cell.row.id });
        },
      },
    });
  },
  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridCellEditingFeature", prototype, table, {
      column_getCanEdit: { fn: getCanEditColumn },
    });
  },
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    const setEditingCell = (updater: Updater<CellPosition | null>) =>
      setStateSlice(instance, "editingCell", updater);

    assignTableAPIs("dataGridCellEditingFeature", table, {
      table_getEditingCell: { fn: () => instance.atoms.editingCell.get() },
      table_resetEditingCell: {
        fn: (defaultState?: boolean) =>
          setEditingCell(defaultState ? null : (instance.initialState.editingCell ?? null)),
      },
      table_setEditingCell: { fn: setEditingCell },
      table_stopEditing: {
        fn: (options?: StopEditingOptions) => {
          if (!instance.atoms.editingCell.get()) {
            return;
          }
          setEditingCell(null);
          const direction = options?.moveToNextRow ? "down" : options?.direction;
          if (direction) {
            instance.navigate(direction);
          }
        },
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridCellEditing = {
      onEditingCellChange: makeStateUpdater("editingCell", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({ editingCell: null, ...initialState }),
};

const dataGridColumnOrderingFeature: TableFeature = {
  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridColumnOrderingFeature", prototype, table, {
      column_getCanOrder: {
        fn: (column: DataGridColumn) => column.columnDef.enableOrdering !== false,
      },
    });
  },
};

// --- Data: writes, undo/redo, row deletion ----------------------------------------------------

const notify = (table: DataGridTable, notice: DataGridNotice) => {
  table.options.onNotice?.(notice);
};

const recordHistory = (table: DataGridTable, changes: CellChange[]) => {
  if (table.options.enableUndoRedo === false) {
    return;
  }
  const maxHistory = table.options.maxUndoHistory ?? DEFAULT_MAX_HISTORY;
  setStateSlice(table, "cellHistory", (history) => ({
    redo: [],
    undo: [...history.undo, changes].slice(-maxHistory),
  }));
};

const updateCells = (table: DataGridTable, updates: CellUpdate | CellUpdate[]): CellUpdate[] => {
  const updateList = Array.isArray(updates) ? updates : [updates];
  if (getIsTableReadOnly(table) || updateList.length === 0) {
    return [];
  }

  const { rowsById } = table.getCoreRowModel();
  const changes: CellChange[] = [];
  const seen = new Set<string>();
  for (const { columnId, rowId, value } of updateList) {
    const row = rowsById[rowId];
    const key = getCellKey(rowId, columnId);
    if (!row || seen.has(key) || !getCanEditCell(table, columnId)) {
      continue;
    }
    seen.add(key);
    const previous = toJsonValue(getRowCellValue(row, columnId));
    if (!getIsSameJsonValue(previous, value)) {
      changes.push({ columnId, next: value, previous, rowId });
    }
  }
  if (changes.length === 0) {
    return [];
  }

  recordHistory(table, changes);
  const accepted = changes.map(({ columnId, next, rowId }) => ({ columnId, rowId, value: next }));
  table.options.onCellsUpdate?.(accepted);
  return accepted;
};

const replayHistory = (table: DataGridTable, direction: "redo" | "undo") => {
  if (getIsTableReadOnly(table) || table.options.enableUndoRedo === false) {
    return;
  }
  const history = table.atoms.cellHistory.get();
  const changes = history[direction].at(-1);
  if (!changes) {
    notify(table, { message: `Nothing to ${direction}`, variant: "success" });
    return;
  }

  const remaining = history[direction].slice(0, -1);
  setStateSlice(
    table,
    "cellHistory",
    direction === "undo"
      ? { redo: [...history.redo, changes], undo: remaining }
      : { redo: remaining, undo: [...history.undo, changes] },
  );

  const updates = changes
    .filter((change) => getCanEditCell(table, change.columnId))
    .map((change) => ({
      columnId: change.columnId,
      rowId: change.rowId,
      value: direction === "undo" ? change.previous : change.next,
    }));
  if (updates.length === 0) {
    return;
  }
  table.options.onCellsUpdate?.(updates);

  const [first] = updates;
  if (first && table.getRowModel().rowsById[first.rowId]) {
    table.setFocusedCell(first.rowId, first.columnId);
  }
  notify(table, {
    message: `${direction === "undo" ? "Undid" : "Redid"} changes to ${pluralizeCells(updates.length)}`,
    variant: "success",
  });
};

/** Drops undo entries that touch deleted rows; replaying them would write to missing records. */
const forgetRowsInHistory = (table: DataGridTable, rowIds: Set<string>) => {
  const keep = (changes: CellChange[]) => changes.every((change) => !rowIds.has(change.rowId));
  setStateSlice(table, "cellHistory", (history) => ({
    redo: history.redo.filter(keep),
    undo: history.undo.filter(keep),
  }));
};

const getDeleteFocusTarget = (table: DataGridTable, rows: DataGridRow[], rowIds: Set<string>) => {
  const firstDeletedIndex = rows.findIndex((row) => rowIds.has(row.id));
  const nextRow =
    rows.slice(firstDeletedIndex + 1).find((row) => !rowIds.has(row.id)) ??
    rows[firstDeletedIndex - 1];
  const focusedColumn = table.getFocusedCell()?.column;
  const columnId =
    focusedColumn && !getIsDataColumn(focusedColumn)
      ? getDisplayColumns(table).find(getIsDataColumn)?.id
      : focusedColumn?.id;
  return nextRow && columnId ? { columnId, rowId: nextRow.id } : null;
};

const deleteRows = async (table: DataGridTable, rowIds: string[]) => {
  const { onRowsDelete, readOnly } = table.options;
  if (readOnly || !onRowsDelete || rowIds.length === 0) {
    return;
  }
  const rowIdSet = new Set(rowIds);
  const { rows } = table.getRowModel();
  const deletedRows = rows.filter((row) => rowIdSet.has(row.id));
  if (deletedRows.length === 0) {
    return;
  }
  const focusTarget = getDeleteFocusTarget(table, rows, rowIdSet);

  await onRowsDelete(
    deletedRows.map((row) => row.id),
    deletedRows.map((row) => row.original),
  );

  forgetRowsInHistory(table, rowIdSet);
  table.resetEditingCell(true);
  table.clearRowSelection();
  if (focusTarget) {
    table.setFocusedCell(focusTarget.rowId, focusTarget.columnId);
    table.options.onCellFocus?.(focusTarget);
  } else {
    table.resetCellSelection(true);
  }
};

const dataGridDataFeature: TableFeature = {
  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridDataFeature", prototype, table, {
      cell_clearValue: {
        fn: (cell: DataGridCell) =>
          updateCells(cell.table, {
            columnId: cell.column.id,
            rowId: cell.row.id,
            value: getEmptyValueForColumn(cell.table, cell.column.id),
          }),
      },
      cell_setValue: {
        fn: (cell: DataGridCell, value: JsonValue) =>
          updateCells(cell.table, { columnId: cell.column.id, rowId: cell.row.id, value }),
      },
    });
  },
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    const getHistory = () => instance.atoms.cellHistory.get();

    assignTableAPIs("dataGridDataFeature", table, {
      table_clearCells: {
        fn: (cells: CellPosition[]) =>
          updateCells(
            instance,
            cells.map(({ columnId, rowId }) => ({
              columnId,
              rowId,
              value: getEmptyValueForColumn(instance, columnId),
            })),
          ),
      },
      table_clearHistory: { fn: () => setStateSlice(instance, "cellHistory", EMPTY_HISTORY) },
      table_deleteRows: { fn: (rowIds: string[]) => deleteRows(instance, rowIds) },
      table_getCanRedo: { fn: () => getHistory().redo.length > 0 },
      table_getCanUndo: { fn: () => getHistory().undo.length > 0 },
      table_getIsReadOnly: { fn: () => getIsTableReadOnly(instance) },
      table_notify: { fn: (notice: DataGridNotice) => notify(instance, notice) },
      table_redo: { fn: () => replayHistory(instance, "redo") },
      table_undo: { fn: () => replayHistory(instance, "undo") },
      table_updateCells: {
        fn: (updates: CellUpdate | CellUpdate[]) => updateCells(instance, updates),
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: Pick<TableOptions_DataGridData<RowData>, "onCellHistoryChange"> = {
      onCellHistoryChange: makeStateUpdater("cellHistory", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({ cellHistory: EMPTY_HISTORY, ...initialState }),
};

// --- Keyboard navigation ----------------------------------------------------------------------

const getHorizontalTarget = (
  table: DataGridTable,
  from: CellPosition,
  direction: "left" | "right",
  ids: string[],
): string => {
  const columnIndex = ids.indexOf(from.columnId);
  const step = (direction === "right") === (table.options.dir === "rtl") ? -1 : 1;
  const adjacent = ids[columnIndex + step];
  return columnIndex !== -1 && adjacent ? adjacent : from.columnId;
};

const getPagedColumnId = (dataColumnIds: string[], from: CellPosition, step: number): string => {
  const columnIndex = dataColumnIds.indexOf(from.columnId);
  if (columnIndex === -1) {
    return from.columnId;
  }
  const nextIndex = Math.min(dataColumnIds.length - 1, Math.max(0, columnIndex + step));
  return dataColumnIds[nextIndex] ?? from.columnId;
};

type VerticalDirection = Extract<
  NavigationDirection,
  "ctrl+down" | "ctrl+up" | "down" | "pagedown" | "pageup" | "up"
>;

const VERTICAL_DIRECTIONS: ReadonlySet<NavigationDirection> = new Set<VerticalDirection>([
  "ctrl+down",
  "ctrl+up",
  "down",
  "pagedown",
  "pageup",
  "up",
]);

const getIsVerticalDirection = (direction: NavigationDirection): direction is VerticalDirection =>
  VERTICAL_DIRECTIONS.has(direction);

const getVerticalRowIndex = (
  direction: VerticalDirection,
  rowIndex: number,
  lastRowIndex: number,
  pageSize: number,
): number => {
  const steps: Record<VerticalDirection, number> = {
    "ctrl+down": lastRowIndex,
    "ctrl+up": -rowIndex,
    down: 1,
    pagedown: pageSize,
    pageup: -pageSize,
    up: -1,
  };
  return Math.min(lastRowIndex, Math.max(0, rowIndex + steps[direction]));
};

/** Row index and column id a navigation key moves to, before resolving the row id. */
const getNavigationIndexes = (
  table: DataGridTable,
  from: CellPosition,
  rowIndex: number,
  direction: NavigationDirection,
  options: NavigateOptions,
): { columnId: string; rowIndex: number } | null => {
  const rowCount = table.getRowModel().rows.length;
  const lastRowIndex = rowCount - 1;
  const columnIds = getDisplayColumns(table).map((column) => column.id);
  const dataColumnIds = getDataColumnIds(table);
  const firstDataColumnId = dataColumnIds[0] ?? from.columnId;
  const lastDataColumnId = dataColumnIds.at(-1) ?? from.columnId;
  const stay = { columnId: from.columnId, rowIndex };

  if (getIsVerticalDirection(direction)) {
    const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    return { ...stay, rowIndex: getVerticalRowIndex(direction, rowIndex, lastRowIndex, pageSize) };
  }

  switch (direction) {
    case "left":
    case "right": {
      const ids = options.extend ? dataColumnIds : columnIds;
      return { ...stay, columnId: getHorizontalTarget(table, from, direction, ids) };
    }
    case "home": {
      return { ...stay, columnId: firstDataColumnId };
    }
    case "end": {
      return { ...stay, columnId: lastDataColumnId };
    }
    case "ctrl+home": {
      return { columnId: firstDataColumnId, rowIndex: 0 };
    }
    case "ctrl+end": {
      return { columnId: lastDataColumnId, rowIndex: lastRowIndex };
    }
    case "pageleft":
    case "pageright": {
      const step = direction === "pageright" ? HORIZONTAL_PAGE_SIZE : -HORIZONTAL_PAGE_SIZE;
      return { ...stay, columnId: getPagedColumnId(dataColumnIds, from, step) };
    }
    case "tab":
    case "shift+tab": {
      const tabbable = new Set(dataColumnIds);
      return getTabTargetCell({
        columnId: from.columnId,
        columnIds,
        getIsColumnTabbable: (columnId) => tabbable.has(columnId),
        isBackward: direction === "shift+tab",
        rowCount,
        rowIndex,
      });
    }
    default: {
      return null;
    }
  }
};

const getNavigationTarget = (
  table: DataGridTable,
  from: CellPosition,
  direction: NavigationDirection,
  options: NavigateOptions = {},
): CellPosition | null => {
  const rowIndex = getRowIndexById(table, from.rowId);
  if (rowIndex === -1) {
    return null;
  }
  const target = getNavigationIndexes(table, from, rowIndex, direction, options);
  const nextRow = target ? table.getRowModel().rows[target.rowIndex] : undefined;
  if (!target || !nextRow || (nextRow.id === from.rowId && target.columnId === from.columnId)) {
    return null;
  }
  return { columnId: target.columnId, rowId: nextRow.id };
};

const navigate = (
  table: DataGridTable,
  direction: NavigationDirection,
  options: NavigateOptions = {},
): CellPosition | null => {
  const ranges = table.atoms.cellSelection.get();
  const activeRange = ranges.at(-1);
  if (!activeRange) {
    return null;
  }

  if (!options.extend) {
    const from = { columnId: activeRange.anchorColumnId, rowId: activeRange.anchorRowId };
    const target = getNavigationTarget(table, from, direction, options);
    if (target) {
      table.setFocusedCell(target.rowId, target.columnId);
      table.setEditingCell(null);
    }
    return target;
  }

  const from = { columnId: activeRange.focusColumnId, rowId: activeRange.focusRowId };
  const target = getNavigationTarget(table, from, direction, options);
  if (target) {
    table.setCellSelection([
      ...ranges.slice(0, -1),
      { ...activeRange, focusColumnId: target.columnId, focusRowId: target.rowId },
    ]);
  }
  return target;
};

const dataGridNavigationFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);

    assignTableAPIs("dataGridNavigationFeature", table, {
      table_getFocusedHeaderColumnId: { fn: () => instance.atoms.focusedHeaderColumnId.get() },
      table_getNavigationTarget: {
        fn: (from: CellPosition, direction: NavigationDirection, options?: NavigateOptions) =>
          getNavigationTarget(instance, from, direction, options),
      },
      table_navigate: {
        fn: (direction: NavigationDirection, options?: NavigateOptions) =>
          navigate(instance, direction, options),
      },
      table_scrollToCell: {
        fn: (rowId: string, columnId: string) =>
          instance.options.onCellScroll?.({ columnId, rowId }),
      },
      table_setFocusedHeaderColumnId: {
        fn: (updater: Updater<string | null>) =>
          setStateSlice(instance, "focusedHeaderColumnId", updater),
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridNavigation = {
      onFocusedHeaderColumnIdChange: makeStateUpdater("focusedHeaderColumnId", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({ focusedHeaderColumnId: null, ...initialState }),
};

// --- Clipboard ----------------------------------------------------------------------------------

const getSelectedCells = (table: DataGridTable): CellPosition[] => {
  const bounds = table.getCellSelectionBounds();
  if (bounds.length === 0) {
    return [];
  }

  const { rows } = table.getRowModel();
  const columnIdsByIndex = new Map<number, string>();
  for (const [columnId, columnIndex] of Object.entries(table.getCellSelectionColumnIndexes())) {
    columnIdsByIndex.set(columnIndex, columnId);
  }
  const dataColumnIds = new Set(getDataColumnIds(table));

  const cells: CellPosition[] = [];
  for (const bound of bounds) {
    for (let rowIndex = bound.minRowIndex; rowIndex <= bound.maxRowIndex; rowIndex += 1) {
      const rowId = rows[rowIndex]?.id;
      if (!rowId) {
        continue;
      }
      for (
        let columnIndex = bound.minColumnIndex;
        columnIndex <= bound.maxColumnIndex;
        columnIndex += 1
      ) {
        const columnId = columnIdsByIndex.get(columnIndex);
        if (columnId && dataColumnIds.has(columnId)) {
          cells.push({ columnId, rowId });
        }
      }
    }
  }
  return cells;
};

interface SerializedCells {
  cellCount: number;
  cellGrid: (CellPosition | null)[][];
  text: string;
}

/** The selection as TSV (plus the cell grid a cut needs to clear its source after pasting). */
const serializeSelectedCells = (table: DataGridTable): SerializedCells | null => {
  const cells = getSelectedCells(table);
  if (cells.length === 0) {
    return null;
  }

  const cellKeys = new Set(cells.map((cell) => getCellKey(cell.rowId, cell.columnId)));
  const rowIds = new Set(cells.map((cell) => cell.rowId));
  const selectedColumnIds = new Set(cells.map((cell) => cell.columnId));
  const rows = table.getRowModel().rows.filter((row) => rowIds.has(row.id));
  const columns = getDisplayColumns(table).filter(
    (column) => getIsDataColumn(column) && selectedColumnIds.has(column.id),
  );

  const cellGrid = rows.map((row) =>
    columns.map((column) =>
      cellKeys.has(getCellKey(row.id, column.id)) ? { columnId: column.id, rowId: row.id } : null,
    ),
  );
  const text = rows
    .map((row) =>
      columns
        .map((column) =>
          cellKeys.has(getCellKey(row.id, column.id))
            ? quoteTsvField(
                serializeCellValue(
                  getRowCellValue(row, column.id),
                  column.columnDef.meta?.cell?.variant,
                ),
              )
            : "",
        )
        .join("\t"),
    )
    .join("\n");

  return { cellCount: cells.length, cellGrid, text };
};

const writeSelectedCells = async (table: DataGridTable, isCut: boolean) => {
  if (isCut && getIsTableReadOnly(table)) {
    return;
  }
  const serialized = serializeSelectedCells(table);
  if (!serialized) {
    return;
  }

  try {
    await navigator.clipboard.writeText(serialized.text);
    if (isCut) {
      table.setCutCellGrid(serialized.cellGrid);
    } else if (table.atoms.cutCellGrid.get().length > 0) {
      table.resetCutCellGrid(true);
    }
    notify(table, {
      message: `${pluralizeCells(serialized.cellCount)} ${isCut ? "cut" : "copied"}`,
      variant: "success",
    });
  } catch (error) {
    notify(table, {
      message: error instanceof Error ? error.message : `Failed to ${isCut ? "cut" : "copy"} cells`,
      variant: "error",
    });
  }
};

const waitForRowCount = async (table: DataGridTable, rowCount: number) => {
  for (
    let attempt = 0;
    attempt < ROWS_ADD_POLL_ATTEMPTS && table.getRowModel().rows.length < rowCount;
    attempt += 1
  ) {
    // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form in browsers
    await new Promise((resolve) => {
      setTimeout(resolve, ROWS_ADD_POLL_INTERVAL_MS);
    });
  }
};

interface PasteTarget {
  columnIndex: number;
  isFill: boolean;
  rowIndex: number;
  values: string[][];
}

/**
 * Where a paste lands. A single value pasted over a multi-cell selection fills the whole
 * selection; anything else pastes from the focused cell down and to the right.
 */
const getPasteTarget = (
  table: DataGridTable,
  focusedCell: CellPosition,
  clipboardRows: string[][],
  dataColumnIds: string[],
): PasteTarget => {
  const target = {
    columnIndex: dataColumnIds.indexOf(focusedCell.columnId),
    isFill: false,
    rowIndex: getRowIndexById(table, focusedCell.rowId),
    values: clipboardRows,
  };
  const singleValue = clipboardRows.length === 1 ? clipboardRows[0] : undefined;
  const selectedCells = getSelectedCells(table);
  if (singleValue?.length !== 1 || singleValue[0] === undefined || selectedCells.length < 2) {
    return target;
  }

  const rowIndexById = new Map(table.getRowModel().rows.map((row, index) => [row.id, index]));
  const positions = selectedCells.flatMap(({ columnId, rowId }) => {
    const rowIndex = rowIndexById.get(rowId) ?? -1;
    const columnIndex = dataColumnIds.indexOf(columnId);
    return rowIndex === -1 || columnIndex === -1 ? [] : [{ columnIndex, rowIndex }];
  });
  if (positions.length === 0) {
    return target;
  }
  const rowIndexes = positions.map((position) => position.rowIndex);
  const columnIndexes = positions.map((position) => position.columnIndex);
  const minRow = Math.min(...rowIndexes);
  const minColumn = Math.min(...columnIndexes);
  const [fill] = singleValue;

  return {
    columnIndex: minColumn,
    isFill: true,
    rowIndex: minRow,
    values: Array.from({ length: Math.max(...rowIndexes) - minRow + 1 }, () =>
      Array.from({ length: Math.max(...columnIndexes) - minColumn + 1 }, () => fill),
    ),
  };
};

interface PastePlan {
  endColumnIndex: number;
  endRowIndex: number;
  movedSourceCells: CellPosition[];
  skippedCount: number;
  updates: CellUpdate[];
}

/** Parses each pasted field for its target column; fields a column can't take are skipped. */
const planPaste = (table: DataGridTable, target: PasteTarget, dataColumnIds: string[]) => {
  const { rows } = table.getRowModel();
  const cutCellGrid = table.atoms.cutCellGrid.get();
  const columnsById = table.getAllFlatColumnsById();
  const plan: PastePlan = {
    endColumnIndex: target.columnIndex,
    endRowIndex: target.rowIndex,
    movedSourceCells: [],
    skippedCount: 0,
    updates: [],
  };

  for (const [pasteRowIndex, pasteRow] of target.values.entries()) {
    const rowIndex = target.rowIndex + pasteRowIndex;
    const rowId = rows[rowIndex]?.id;
    if (!rowId) {
      break;
    }
    for (const [pasteColumnIndex, text] of pasteRow.entries()) {
      const columnIndex = target.columnIndex + pasteColumnIndex;
      const columnId = dataColumnIds[columnIndex];
      if (!columnId) {
        break;
      }
      plan.endRowIndex = Math.max(plan.endRowIndex, rowIndex);
      plan.endColumnIndex = Math.max(plan.endColumnIndex, columnIndex);

      const column = columnsById[columnId];
      const parsed =
        column && column.getCanEdit() && !getHasCustomCell(column)
          ? parsePastedCellValue(text, column.columnDef.meta?.cell)
          : null;
      if (!parsed) {
        plan.skippedCount += 1;
        continue;
      }
      plan.updates.push({ columnId, rowId, value: parsed.value });
      const sourceCell = target.isFill
        ? cutCellGrid[0]?.[0]
        : cutCellGrid[pasteRowIndex]?.[pasteColumnIndex];
      if (sourceCell) {
        plan.movedSourceCells.push(sourceCell);
      }
    }
  }
  return plan;
};

const applyPaste = (
  table: DataGridTable,
  target: PasteTarget,
  plan: PastePlan,
  dataColumnIds: string[],
) => {
  const written = new Set(plan.updates.map((update) => getCellKey(update.rowId, update.columnId)));
  const clearedSources = plan.movedSourceCells
    .filter((cell) => !written.has(getCellKey(cell.rowId, cell.columnId)))
    .map((cell) => ({ ...cell, value: getEmptyValueForColumn(table, cell.columnId) }));
  table.resetCutCellGrid(true);
  updateCells(table, [...plan.updates, ...clearedSources]);

  const { rows } = table.getRowModel();
  const anchorRowId = rows[target.rowIndex]?.id;
  const anchorColumnId = dataColumnIds[target.columnIndex];
  const focusRowId = rows[plan.endRowIndex]?.id;
  const focusColumnId = dataColumnIds[plan.endColumnIndex];
  if (anchorRowId && anchorColumnId && focusRowId && focusColumnId) {
    table.selectCellRange({ anchorColumnId, anchorRowId, focusColumnId, focusRowId });
  }

  const pasted = pluralizeCells(plan.updates.length);
  notify(table, {
    message:
      plan.skippedCount > 0 ? `${pasted} pasted, ${plan.skippedCount} skipped` : `${pasted} pasted`,
    variant: "success",
  });
};

const pasteCells = async (table: DataGridTable, { expandRows = false }: PasteCellsOptions = {}) => {
  const focusedCell = table.getFocusedCell();
  if (getIsTableReadOnly(table) || !focusedCell) {
    return;
  }

  const pasteDialog = table.atoms.pasteDialog.get();
  const dataColumnIds = getDataColumnIds(table);

  try {
    const clipboardText = pasteDialog.clipboardText || (await navigator.clipboard.readText());
    if (!clipboardText) {
      return;
    }
    const target = getPasteTarget(
      table,
      { columnId: focusedCell.column.id, rowId: focusedCell.row.id },
      parseTsv(clipboardText, dataColumnIds.length),
      dataColumnIds,
    );
    if (target.rowIndex === -1 || target.columnIndex === -1) {
      return;
    }

    const rowCount = table.getRowModel().rows.length;
    const rowsNeeded = target.rowIndex + target.values.length - rowCount;
    const { onRowsAdd } = table.options;
    if (rowsNeeded > 0 && onRowsAdd) {
      if (!expandRows && !pasteDialog.clipboardText) {
        table.setPasteDialog({ clipboardText, open: true, rowsNeeded });
        return;
      }
      if (expandRows) {
        await onRowsAdd(rowsNeeded);
        await waitForRowCount(table, rowCount + rowsNeeded);
      }
    }

    const plan = planPaste(table, target, dataColumnIds);
    if (plan.updates.length > 0) {
      applyPaste(table, target, plan, dataColumnIds);
    } else if (plan.skippedCount > 0) {
      notify(table, {
        message: `${pluralizeCells(plan.skippedCount)} skipped: values don't fit the columns`,
        variant: "error",
      });
    }
    if (pasteDialog.open) {
      table.resetPasteDialog(true);
    }
  } catch (error) {
    notify(table, {
      message: error instanceof Error ? error.message : "Failed to paste. Please try again.",
      variant: "error",
    });
  }
};

const dataGridClipboardFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    const setCutCellGrid = (updater: Updater<(CellPosition | null)[][]>) =>
      setStateSlice(instance, "cutCellGrid", updater);
    const setPasteDialog = (updater: Updater<PasteDialogState>) =>
      setStateSlice(instance, "pasteDialog", updater);

    assignTableAPIs("dataGridClipboardFeature", table, {
      table_copySelectedCells: { fn: () => writeSelectedCells(instance, false) },
      table_cutSelectedCells: { fn: () => writeSelectedCells(instance, true) },
      table_getCutCellGrid: { fn: () => instance.atoms.cutCellGrid.get() },
      table_getPasteDialog: { fn: () => instance.atoms.pasteDialog.get() },
      table_getSelectedCells: { fn: () => getSelectedCells(instance) },
      table_pasteCells: { fn: (options?: PasteCellsOptions) => pasteCells(instance, options) },
      table_resetCutCellGrid: {
        fn: (defaultState?: boolean) =>
          setCutCellGrid(defaultState ? [] : (instance.initialState.cutCellGrid ?? [])),
      },
      table_resetPasteDialog: {
        fn: (defaultState?: boolean) =>
          setPasteDialog(
            defaultState
              ? DEFAULT_PASTE_DIALOG
              : (instance.initialState.pasteDialog ?? DEFAULT_PASTE_DIALOG),
          ),
      },
      table_setCutCellGrid: { fn: setCutCellGrid },
      table_setPasteDialog: { fn: setPasteDialog },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridClipboard = {
      onCutCellGridChange: makeStateUpdater("cutCellGrid", table),
      onPasteDialogChange: makeStateUpdater("pasteDialog", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    cutCellGrid: [],
    pasteDialog: DEFAULT_PASTE_DIALOG,
    ...initialState,
  }),
};

// --- Search -----------------------------------------------------------------------------------

/**
 * Per-table search cache: lower-cased cell texts per row object (rows keep their identity until
 * their data changes), so typing a longer query only rescans rows that matched before.
 */
interface SearchCache {
  columnsKey: string;
  previous: {
    matchedRowIndexes: number[];
    query: string;
    rows: DataGridRow[];
  } | null;
  textsByRow: WeakMap<RowData, string[]>;
}

const getRowSearchTexts = (row: DataGridRow, columnIds: string[], cache: SearchCache) => {
  let texts = cache.textsByRow.get(row.original);
  if (!texts) {
    texts = columnIds.map((columnId) =>
      getTextCellValue(getRowCellValue(row, columnId)).toLowerCase(),
    );
    cache.textsByRow.set(row.original, texts);
  }
  return texts;
};

const getSearchMatches = (
  query: string,
  rows: DataGridRow[],
  columnIds: string[],
  cache: SearchCache,
): CellPosition[] => {
  const lowerQuery = query.trim().toLowerCase();
  const columnsKey = columnIds.join("\u0000");
  if (cache.columnsKey !== columnsKey) {
    cache.columnsKey = columnsKey;
    cache.textsByRow = new WeakMap();
    cache.previous = null;
  }
  if (!lowerQuery) {
    cache.previous = null;
    return [];
  }

  const { previous } = cache;
  const candidateIndexes =
    previous && previous.rows === rows && lowerQuery.includes(previous.query)
      ? previous.matchedRowIndexes
      : rows.map((_, index) => index);

  const matches: CellPosition[] = [];
  const matchedRowIndexes: number[] = [];
  for (const rowIndex of candidateIndexes) {
    const row = rows[rowIndex];
    if (!row) {
      continue;
    }
    const texts = getRowSearchTexts(row, columnIds, cache);
    let matched = false;
    for (const [index, text] of texts.entries()) {
      const columnId = columnIds[index];
      if (columnId !== undefined && text.includes(lowerQuery)) {
        matches.push({ columnId, rowId: row.id });
        matched = true;
      }
    }
    if (matched) {
      matchedRowIndexes.push(rowIndex);
    }
  }

  cache.previous = { matchedRowIndexes, query: lowerQuery, rows };
  return matches;
};

const groupMatchesByRowId = (matches: CellPosition[]): Map<string, Set<string>> => {
  const byRowId = new Map<string, Set<string>>();
  for (const { columnId, rowId } of matches) {
    const columnIds = byRowId.get(rowId) ?? new Set<string>();
    columnIds.add(columnId);
    byRowId.set(rowId, columnIds);
  }
  return byRowId;
};

const goToSearchMatch = (table: DataGridTable, step: -1 | 1) => {
  const matches = table.getSearchMatches();
  if (matches.length === 0) {
    return;
  }
  const index = (table.atoms.searchMatchIndex.get() + step + matches.length) % matches.length;
  const match = matches[index];
  if (match) {
    setStateSlice(table, "searchMatchIndex", index);
    table.setFocusedCell(match.rowId, match.columnId);
  }
};

const dataGridSearchFeature: TableFeature = {
  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridSearchFeature", prototype, table, {
      cell_getIsActiveSearchMatch: {
        fn: (cell: DataGridCell) => {
          const match = cell.table.getActiveSearchMatch();
          return match?.rowId === cell.row.id && match.columnId === cell.column.id;
        },
      },
      cell_getIsSearchMatch: {
        fn: (cell: DataGridCell) =>
          cell.table.getSearchMatchesByRowId().get(cell.row.id)?.has(cell.column.id) ?? false,
      },
    });
  },
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    const cache: SearchCache = { columnsKey: "", previous: null, textsByRow: new WeakMap() };

    const setSearchQuery = (query: string) => {
      setStateSlice(instance, "searchQuery", query);
      const [firstMatch] = instance.getSearchMatches();
      setStateSlice(instance, "searchMatchIndex", firstMatch ? 0 : -1);
      if (firstMatch) {
        instance.setFocusedCell(firstMatch.rowId, firstMatch.columnId);
      }
    };

    assignTableAPIs("dataGridSearchFeature", table, {
      table_closeSearch: {
        fn: () => {
          setStateSlice(instance, "searchQuery", "");
          setStateSlice(instance, "searchMatchIndex", -1);
          setStateSlice(instance, "searchOpen", false);
        },
      },
      table_getActiveSearchMatch: {
        fn: () => instance.getSearchMatches()[instance.atoms.searchMatchIndex.get()] ?? null,
      },
      table_getSearchMatchIndex: { fn: () => instance.atoms.searchMatchIndex.get() },
      table_getSearchMatches: {
        fn: (query: string, rows: DataGridRow[]) =>
          getSearchMatches(query, rows, getDataColumnIds(instance), cache),
        // The pinned regions' column lists are memoized, so they stand in for the display order.
        memoDeps: () => [
          instance.atoms.searchQuery.get(),
          instance.getRowModel().rows,
          instance.getStartVisibleLeafColumns(),
          instance.getCenterVisibleLeafColumns(),
          instance.getEndVisibleLeafColumns(),
        ],
      },
      table_getSearchMatchesByRowId: {
        fn: groupMatchesByRowId,
        memoDeps: () => [instance.getSearchMatches()],
      },
      table_getSearchOpen: { fn: () => instance.atoms.searchOpen.get() },
      table_getSearchQuery: { fn: () => instance.atoms.searchQuery.get() },
      table_goToNextSearchMatch: { fn: () => goToSearchMatch(instance, 1) },
      table_goToPrevSearchMatch: { fn: () => goToSearchMatch(instance, -1) },
      table_openSearch: {
        fn: () => {
          if (instance.options.enableSearch) {
            setStateSlice(instance, "searchOpen", true);
          }
        },
      },
      table_setSearchQuery: { fn: setSearchQuery },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridSearch = {
      onSearchMatchIndexChange: makeStateUpdater("searchMatchIndex", table),
      onSearchOpenChange: makeStateUpdater("searchOpen", table),
      onSearchQueryChange: makeStateUpdater("searchQuery", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    searchMatchIndex: -1,
    searchOpen: false,
    searchQuery: "",
    ...initialState,
  }),
};

// --- Cell/row selection, drag selection, context menu -----------------------------------------

const getHasRowSelection = (table: DataGridTable): boolean =>
  Object.keys(table.atoms.rowSelection.get()).length > 0;

const clearRowSelection = (table: DataGridTable) => {
  if (getHasRowSelection(table)) {
    table.setRowSelection({});
  }
};

const selectAllDataCells = (table: DataGridTable) => {
  const { rows } = table.getRowModel();
  const dataColumnIds = getDataColumnIds(table);
  const anchorRowId = rows[0]?.id;
  const focusRowId = rows.at(-1)?.id;
  const [anchorColumnId] = dataColumnIds;
  const focusColumnId = dataColumnIds.at(-1);
  if (!anchorRowId || !focusRowId || !anchorColumnId || !focusColumnId) {
    return;
  }
  const allRange = { anchorColumnId, anchorRowId, focusColumnId, focusRowId };
  const focusedCell = getFocusedCellPosition(table.atoms.cellSelection.get());
  // The focused cell stays the active (last) range so focus doesn't jump.
  table.setCellSelection(
    focusedCell
      ? [
          allRange,
          {
            anchorColumnId: focusedCell.columnId,
            anchorRowId: focusedCell.rowId,
            focusColumnId: focusedCell.columnId,
            focusRowId: focusedCell.rowId,
          },
        ]
      : [allRange],
  );
};

const getIsCellSelected = (table: DataGridTable, rowId: string, columnId: string): boolean => {
  const ranges = table.atoms.cellSelection.get();
  if (!table.options.enableSingleCellSelection && !getHasCellRangeSelection(ranges)) {
    return false;
  }
  if (getHasRowSelection(table) && !table.atoms.rowSelection.get()[rowId]) {
    return false;
  }
  const row = table.getRowModel().rowsById[rowId];
  return row?.getAllCellsByColumnId()[columnId]?.getIsSelected() ?? false;
};

const dataGridSelectionFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);

    const clearSelection = () => {
      const focusedCell = getFocusedCellPosition(instance.atoms.cellSelection.get());
      if (focusedCell) {
        instance.setFocusedCell(focusedCell.rowId, focusedCell.columnId);
      } else {
        instance.resetCellSelection(true);
      }
      clearRowSelection(instance);
      setStateSlice(instance, "cellDragAnchor", null);
    };

    assignTableAPIs("dataGridSelectionFeature", table, {
      table_clearRowSelection: { fn: () => clearRowSelection(instance) },
      table_clearSelection: { fn: clearSelection },
      table_closeContextMenu: {
        fn: () => {
          const contextMenu = instance.atoms.contextMenu.get();
          if (contextMenu.open) {
            setStateSlice(instance, "contextMenu", { ...contextMenu, open: false });
          }
        },
      },
      table_endCellDrag: {
        fn: () => {
          if (instance.atoms.cellDragAnchor.get()) {
            setStateSlice(instance, "cellDragAnchor", null);
          }
        },
      },
      table_extendCellSelectionTo: {
        fn: (cell: CellPosition) => {
          instance.setCellSelection((ranges) => {
            const activeRange = ranges.at(-1);
            const extended = activeRange
              ? { ...activeRange, focusColumnId: cell.columnId, focusRowId: cell.rowId }
              : {
                  anchorColumnId: cell.columnId,
                  anchorRowId: cell.rowId,
                  focusColumnId: cell.columnId,
                  focusRowId: cell.rowId,
                };
            return [...ranges.slice(0, -1), extended];
          });
        },
      },
      table_getCellDragAnchor: { fn: () => instance.atoms.cellDragAnchor.get() },
      table_getContextMenu: { fn: () => instance.atoms.contextMenu.get() },
      table_getHasCellRangeSelection: {
        fn: () => getHasCellRangeSelection(instance.atoms.cellSelection.get()),
      },
      table_getHasRowSelection: { fn: () => getHasRowSelection(instance) },
      table_getIsCellSelected: {
        fn: (rowId: string, columnId: string) => getIsCellSelected(instance, rowId, columnId),
      },
      table_getSelectedRangeCellCount: {
        fn: () =>
          instance.options.enableSingleCellSelection ||
          getHasCellRangeSelection(instance.atoms.cellSelection.get())
            ? instance.getSelectedCellCount()
            : 0,
      },
      table_openContextMenu: {
        fn: ({ x, y }: { x: number; y: number }) =>
          setStateSlice(instance, "contextMenu", { open: true, x, y }),
      },
      table_selectAllDataCells: { fn: () => selectAllDataCells(instance) },
      table_selectColumnCells: {
        fn: (columnId: string) => {
          if (!instance.options.enableColumnSelection) {
            clearSelection();
            return;
          }
          const { rows } = instance.getRowModel();
          const anchorRowId = rows[0]?.id;
          const focusRowId = rows.at(-1)?.id;
          if (anchorRowId && focusRowId) {
            instance.selectCellRange({
              anchorColumnId: columnId,
              anchorRowId,
              focusColumnId: columnId,
              focusRowId,
            });
          }
        },
      },
      table_startCellDrag: {
        fn: (cell: CellPosition) => {
          clearRowSelection(instance);
          setStateSlice(instance, "cellDragAnchor", cell);
        },
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridSelection = {
      onCellDragAnchorChange: makeStateUpdater("cellDragAnchor", table),
      onContextMenuChange: makeStateUpdater("contextMenu", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    cellDragAnchor: null,
    contextMenu: DEFAULT_CONTEXT_MENU,
    ...initialState,
  }),
};

export const dataGridFeatures = tableFeatures({
  cellSelectionFeature,
  columnMeta: metaHelper<DataGridColumnMeta>(),
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  dataGridCellEditingFeature,
  dataGridClipboardFeature,
  dataGridColumnOrderingFeature,
  dataGridDataFeature,
  dataGridNavigationFeature,
  dataGridRowHeightFeature,
  dataGridSearchFeature,
  dataGridSelectionFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
    text: sortFn_text,
  },
  sortedRowModel: createSortedRowModel(),
});

export type DataGridFeatures = typeof dataGridFeatures;
