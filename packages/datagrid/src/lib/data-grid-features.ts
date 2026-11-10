import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { RowHeight } from "@repo/contract/crm/view-schema";
import { pluralize } from "@repo/contract/text";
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
  getDataColumnIds,
  getDisplayColumns,
  getHasCustomCell,
  getIsDataColumn,
  getRowCellValue,
  getRowIndexById,
} from "./data-grid-columns";
import { CANCEL, COMMIT, NO_DRAFT, transitionEdit, VALUE_SEED } from "./data-grid-edit";
import type {
  EditAccess,
  EditEnd,
  EditEvent,
  EditOutcome,
  EditSeed,
  EditSession,
  EditStep,
} from "./data-grid-edit";
import {
  getCellKey,
  getCellRange,
  getFocusedCellPosition,
  getHasCellRangeSelection,
  getIsSameCell,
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
  NavigationDirection,
  PasteDialogState,
} from "./data-grid-types";
import {
  getEmptyCellValue,
  getIsSameCellValue,
  parsePastedCellValue,
  parseTsv,
  quoteTsvField,
  serializeCellValue,
  toJsonValue,
} from "./data-grid-values";

/**
 * The data grid as TanStack Table v9 features. All grid state (focus, the edit session,
 * clipboard, undo history, …) lives in each table instance's atoms, so grids never share state.
 *
 * Writes go through one path: `table.updateCells(updates)` → `options.onCellsUpdate(updates)`,
 * keyed by row id. The grid never mutates `data`; the caller persists the updates and feeds the
 * new rows back (optimistically, for a snappy grid).
 */

const DEFAULT_ROW_HEIGHT: RowHeight = "short";
const MAX_UNDO_STEPS = 100;
const DEFAULT_PAGE_SIZE = 10;
const HORIZONTAL_PAGE_SIZE = 5;
const ROWS_ADD_POLL_INTERVAL_MS = 100;
const ROWS_ADD_POLL_ATTEMPTS = 50;
const DEFAULT_PASTE_DIALOG: PasteDialogState = { clipboardText: "", open: false, rowsNeeded: 0 };
const DEFAULT_CONTEXT_MENU: ContextMenuState = { open: false, x: 0, y: 0 };
const EMPTY_HISTORY: CellHistoryState = { redo: [], undo: [] };

interface NavigateOptions {
  extend?: boolean;
  pageSize?: number;
}

interface PasteCellsOptions {
  expandRows?: boolean;
}

interface TableState_DataGridRowHeight {
  rowHeight: RowHeight;
}

interface TableOptions_DataGridRowHeight {
  onRowHeightChange?: OnChangeFn<RowHeight>;
}

interface Table_DataGridRowHeight {
  getRowHeight: () => RowHeight;
  getRowSize: () => number;
  setRowHeight: (updater: Updater<RowHeight>) => void;
}

interface TableState_DataGridCellEditing {
  editSession: EditSession | null;
}

interface TableOptions_DataGridCellEditing {
  /** Set to `false` to make every cell read-only while keeping selection and copy. */
  enableCellEditing?: boolean;
  onEditSessionChange?: OnChangeFn<EditSession | null>;
}

interface ColumnDef_DataGridCellEditing {
  /**
   * Core cells are editable unless this is `false`. Custom cells (`columnDef.cell`) are
   * read-only unless this is `true`; an editable custom cell renders its own editor while
   * `cell.getEditSession()` is set and ends it with `cell.endEdit({ kind: "pick", value })` or
   * `cell.endEdit(CANCEL)`.
   */
  enableCellEditing?: boolean;
}

interface Table_DataGridCellEditing {
  /** Ends the open session, whichever cell it is on. */
  endEdit: (end: EditEnd) => EditOutcome;
  getEditSession: () => EditSession | null;
}

interface Column_DataGridCellEditing {
  getCanEdit: () => boolean;
}

interface Cell_DataGridCellEditing {
  /** Ends this cell's session; another cell's, or none, is refused. */
  endEdit: (end: EditEnd) => EditOutcome;
  getCanEdit: () => boolean;
  /** The open session when it is this cell's. */
  getEditSession: () => EditSession | null;
  /** The editor's text no longer reads as a value: closing it keeps the stored one. */
  resetDraft: () => EditOutcome;
  /** The value the editor would write; only a draft is ever written by a commit. */
  setDraft: (value: JsonValue) => EditOutcome;
  /** Focuses the cell alone (no range, no checked rows) and opens its editor. */
  startEdit: (seed?: EditSeed) => EditOutcome;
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
  /**
   * Persists cell writes: single edits, paste, fill, clear, cut and undo/redo, keyed by row id.
   * Without it the grid is read-only.
   */
  onCellsUpdate?: (updates: CellUpdate[]) => void;
  onCellHistoryChange?: OnChangeFn<CellHistoryState>;
  /** Deletes rows (Ctrl+Backspace, context menu) unless the grid is read-only. Omit to disable. */
  onRowsDelete?: (rowIds: string[], rows: TData[]) => Promise<void> | void;
  /** Status messages (copy, paste, undo, …); `useDataGrid` shows them as sonner toasts. */
  onNotice?: (notice: DataGridNotice) => void;
  /** Read-only grid: selection and copy still work. */
  readOnly?: boolean;
}

interface Table_DataGridData {
  /** Deletes the given loaded rows through `onRowsDelete`, when `getCanDeleteRows()`. */
  deleteRows: (rowIds: string[]) => Promise<void>;
  /** Whether rows can be deleted: `onRowsDelete` is set and the grid is not read-only. */
  getCanDeleteRows: () => boolean;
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
  setValue: (value: JsonValue) => void;
}

interface TableState_DataGridNavigation {
  focusedHeaderColumnId: string | null;
}

interface TableOptions_DataGridNavigation {
  onCellFocus?: (cell: CellPosition) => void;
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
  setFocusedHeaderColumnId: (updater: Updater<string | null>) => void;
}

interface TableState_DataGridClipboard {
  cutCellGrid: (CellPosition | null)[][];
  pasteDialog: PasteDialogState;
}

interface TableOptions_DataGridClipboard {
  enablePaste?: boolean;
  onCutCellGridChange?: OnChangeFn<(CellPosition | null)[][]>;
  onPasteDialogChange?: OnChangeFn<PasteDialogState>;
  /**
   * Adds `count` empty rows when a paste needs more rows than are loaded. The paste fills the
   * rows below the focused one, so add them after the last loaded row.
   */
  onRowsAdd?: (count: number) => Promise<void> | void;
}

interface Table_DataGridClipboard {
  /**
   * Clears the selected cells to each column's empty value (Delete, Backspace, the context menu's
   * Clear), then drops a range selection and a pending cut.
   */
  clearSelectedCells: () => void;
  copySelectedCells: () => Promise<void>;
  cutSelectedCells: () => Promise<void>;
  getCutCellGrid: () => (CellPosition | null)[][];
  getSelectedCells: () => CellPosition[];
  pasteCells: (options?: PasteCellsOptions) => Promise<void>;
  resetCutCellGrid: (defaultState?: boolean) => void;
  resetPasteDialog: (defaultState?: boolean) => void;
  setCutCellGrid: (updater: Updater<(CellPosition | null)[][]>) => void;
  setPasteDialog: (updater: Updater<PasteDialogState>) => void;
}

interface TableState_DataGridSelection {
  cellDragAnchor: CellPosition | null;
  contextMenu: ContextMenuState;
}

interface TableOptions_DataGridSelection {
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
  getHasCellRangeSelection: () => boolean;
  getIsCellSelected: (rowId: string, columnId: string) => boolean;
  openContextMenu: (position: { x: number; y: number }) => void;
  selectAllDataCells: () => void;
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
    dataGridSelectionFeature: TableFeature;
  }

  interface TableState_FeatureMap {
    dataGridCellEditingFeature: TableState_DataGridCellEditing;
    dataGridClipboardFeature: TableState_DataGridClipboard;
    dataGridDataFeature: TableState_DataGridData;
    dataGridNavigationFeature: TableState_DataGridNavigation;
    dataGridRowHeightFeature: TableState_DataGridRowHeight;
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

const getIsTableReadOnly = (table: DataGridTable): boolean =>
  Boolean(table.options.readOnly) || !table.options.onCellsUpdate;

const getColumnVariant = (table: DataGridTable, columnId: string) =>
  table.getAllFlatColumnsById()[columnId]?.columnDef.meta?.cell?.variant;

const getEmptyValueForColumn = (table: DataGridTable, columnId: string): JsonValue =>
  getEmptyCellValue(getColumnVariant(table, columnId));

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

const dataGridRowHeightFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridRowHeightFeature", table, {
      table_getRowHeight: { fn: () => instance.atoms.rowHeight.get() },
      table_getRowSize: { fn: () => getRowHeightValue(instance.atoms.rowHeight.get()) },
      table_setRowHeight: {
        fn: (updater: Updater<RowHeight>) => setStateSlice(instance, "rowHeight", updater),
      },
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

const getEditAccess = (column: DataGridColumn): EditAccess => {
  if (!getCanEditColumn(column)) {
    return "read-only";
  }
  return column.columnDef.meta?.cell?.variant === "checkbox" ? "no-editor" : "editable";
};

const getCellPosition = (cell: DataGridCell): CellPosition => ({
  columnId: cell.column.id,
  rowId: cell.row.id,
});

const STARTED: EditOutcome = { kind: "started" };
const DRAFTED: EditOutcome = { kind: "drafted" };
const CANCELLED: EditOutcome = { kind: "cancelled" };

/**
 * Applies a step. An end clears the session before it writes or moves: the focus move would
 * otherwise trip the selection guard into ending it again, and a trailing blur or popover close
 * finds no session and is refused, so every session ends exactly once.
 */
const applyEditStep = (table: DataGridTable, step: EditStep): EditOutcome => {
  switch (step.kind) {
    case "refuse": {
      return { kind: "refused", reason: step.reason };
    }
    case "open": {
      const { cell } = step.session;
      table.clearRowSelection();
      table.setFocusedCell(cell.rowId, cell.columnId);
      setStateSlice(table, "editSession", step.session);
      return STARTED;
    }
    case "draft": {
      setStateSlice(table, "editSession", step.session);
      return DRAFTED;
    }
    case "cancel": {
      setStateSlice(table, "editSession", null);
      return CANCELLED;
    }
    case "commit": {
      setStateSlice(table, "editSession", null);
      const [written = null] = step.write ? table.updateCells(step.write) : [];
      if (step.move) {
        table.navigate(step.move);
      }
      return { kind: "committed", written };
    }
    default: {
      return step satisfies never;
    }
  }
};

const runEdit = (table: DataGridTable, event: EditEvent): EditOutcome =>
  applyEditStep(table, transitionEdit(table.atoms.editSession.get(), event));

/**
 * The cell edit session: one at a time, on the focused cell alone. Editors push drafts as the
 * person types; an end writes the pick or the draft through `updateCells` (read-only check,
 * no-op skip, undo history), so an editor closed untouched writes nothing.
 *
 * A focus move or a new range commits the open edit: a guard on `cellSelection` ends the session
 * when the focused cell leaves it or a range appears, so callers that move focus never end
 * sessions by hand. The guard assumes `cellSelection` is uncontrolled (the grid never passes it
 * as state). Row selection is controlled and publishes after React commits, so
 * `onRowSelectionChange` ends the session itself.
 */
const dataGridCellEditingFeature: TableFeature = {
  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridCellEditingFeature", prototype, table, {
      cell_endEdit: {
        fn: (cell: DataGridCell, end: EditEnd) =>
          runEdit(cell.table, { cell: getCellPosition(cell), end, kind: "end" }),
      },
      cell_getCanEdit: { fn: (cell: DataGridCell) => getCanEditColumn(cell.column) },
      cell_getEditSession: {
        fn: (cell: DataGridCell) => {
          const session = cell.table.atoms.editSession.get();
          return getIsSameCell(session?.cell, getCellPosition(cell)) ? session : null;
        },
      },
      cell_resetDraft: {
        fn: (cell: DataGridCell) =>
          runEdit(cell.table, { cell: getCellPosition(cell), draft: NO_DRAFT, kind: "draft" }),
      },
      cell_setDraft: {
        fn: (cell: DataGridCell, value: JsonValue) =>
          runEdit(cell.table, {
            cell: getCellPosition(cell),
            draft: { kind: "value", value },
            kind: "draft",
          }),
      },
      cell_startEdit: {
        fn: (cell: DataGridCell, seed: EditSeed = VALUE_SEED) =>
          runEdit(cell.table, {
            access: getEditAccess(cell.column),
            cell: getCellPosition(cell),
            kind: "start",
            seed,
          }),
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
    assignTableAPIs("dataGridCellEditingFeature", table, {
      table_endEdit: {
        fn: (end: EditEnd) => runEdit(instance, { cell: null, end, kind: "end" }),
      },
      table_getEditSession: { fn: () => instance.atoms.editSession.get() },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridCellEditing = {
      onEditSessionChange: makeStateUpdater("editSession", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({ editSession: null, ...initialState }),
  initTableInstanceData: (table) => {
    const instance = asDataGrid(table);
    // Lives as long as the table: both atoms belong to it.
    instance.atoms.cellSelection.subscribe(() => {
      const session = instance.atoms.editSession.get();
      const ranges = instance.atoms.cellSelection.get();
      if (
        session &&
        (getHasCellRangeSelection(ranges) ||
          !getIsSameCell(getFocusedCellPosition(ranges), session.cell))
      ) {
        runEdit(instance, { cell: null, end: COMMIT, kind: "end" });
      }
    });
  },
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

const notify = (table: DataGridTable, notice: DataGridNotice) => {
  table.options.onNotice?.(notice);
};

const recordHistory = (table: DataGridTable, changes: CellChange[]) => {
  setStateSlice(table, "cellHistory", (history) => ({
    redo: [],
    undo: [...history.undo, changes].slice(-MAX_UNDO_STEPS),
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
    if (!getIsSameCellValue(previous, value, getColumnVariant(table, columnId))) {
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
  if (getIsTableReadOnly(table)) {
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
    message: `${direction === "undo" ? "Undid" : "Redid"} changes to ${pluralize(updates.length, "cell")}`,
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
      ? getDataColumnIds(table)[0]
      : focusedColumn?.id;
  return nextRow && columnId ? { columnId, rowId: nextRow.id } : null;
};

const getCanDeleteRows = (table: DataGridTable): boolean =>
  !getIsTableReadOnly(table) && Boolean(table.options.onRowsDelete);

const deleteRows = async (table: DataGridTable, rowIds: string[]) => {
  if (!getCanDeleteRows(table) || rowIds.length === 0) {
    return;
  }
  const rowIdSet = new Set(rowIds);
  const { rows } = table.getRowModel();
  const deletedRows = rows.filter((row) => rowIdSet.has(row.id));
  if (deletedRows.length === 0) {
    return;
  }
  const focusTarget = getDeleteFocusTarget(table, rows, rowIdSet);
  const session = table.atoms.editSession.get();
  if (session) {
    table.endEdit(rowIdSet.has(session.cell.rowId) ? CANCEL : COMMIT);
  }

  await table.options.onRowsDelete?.(
    deletedRows.map((row) => row.id),
    deletedRows.map((row) => row.original),
  );

  forgetRowsInHistory(table, rowIdSet);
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
      table_deleteRows: { fn: (rowIds: string[]) => deleteRows(instance, rowIds) },
      table_getCanDeleteRows: { fn: () => getCanDeleteRows(instance) },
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

const getHorizontalTarget = (
  from: CellPosition,
  direction: "left" | "right",
  ids: string[],
): string => {
  const columnIndex = ids.indexOf(from.columnId);
  const step = direction === "right" ? 1 : -1;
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
      return { ...stay, columnId: getHorizontalTarget(from, direction, ids) };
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
      message: `${pluralize(serialized.cellCount, "cell")} ${isCut ? "cut" : "copied"}`,
      variant: "success",
    });
  } catch (error) {
    notify(table, {
      message: error instanceof Error ? error.message : `Failed to ${isCut ? "cut" : "copy"} cells`,
      variant: "error",
    });
  }
};

const clearSelectedCells = (table: DataGridTable) => {
  const cells = getSelectedCells(table);
  if (cells.length === 0 || getIsTableReadOnly(table)) {
    return;
  }
  const cleared = updateCells(
    table,
    cells.map(({ columnId, rowId }) => ({
      columnId,
      rowId,
      value: getEmptyValueForColumn(table, columnId),
    })),
  );
  if (table.getHasCellRangeSelection()) {
    table.clearSelection();
  }
  if (table.atoms.cutCellGrid.get().length > 0) {
    table.resetCutCellGrid(true);
  }
  if (cleared.length > 0) {
    notify(table, { message: `${pluralize(cleared.length, "cell")} cleared`, variant: "success" });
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

  const pasted = pluralize(plan.updates.length, "cell");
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
  const focused = { columnId: focusedCell.column.id, rowId: focusedCell.row.id };

  try {
    const clipboardText = pasteDialog.clipboardText || (await navigator.clipboard.readText());
    if (!clipboardText) {
      return;
    }
    const clipboardRows = parseTsv(clipboardText, dataColumnIds.length);
    let target = getPasteTarget(table, focused, clipboardRows, dataColumnIds);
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
        // New rows that land above the focused row shift it down: find it again by id, so
        // the values go where the paste started (a row that is gone pastes nothing).
        target = getPasteTarget(table, focused, clipboardRows, dataColumnIds);
      }
    }

    const plan = planPaste(table, target, dataColumnIds);
    if (plan.updates.length > 0) {
      applyPaste(table, target, plan, dataColumnIds);
    } else if (plan.skippedCount > 0) {
      notify(table, {
        message: `${pluralize(plan.skippedCount, "cell")} skipped: values don't fit the columns`,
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
      table_clearSelectedCells: { fn: () => clearSelectedCells(instance) },
      table_copySelectedCells: { fn: () => writeSelectedCells(instance, false) },
      table_cutSelectedCells: { fn: () => writeSelectedCells(instance, true) },
      table_getCutCellGrid: { fn: () => instance.atoms.cutCellGrid.get() },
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

const clearRowSelection = (table: DataGridTable) => {
  if (table.getIsSomeRowsSelected()) {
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
  table.setCellSelection(focusedCell ? [allRange, getCellRange(focusedCell)] : [allRange]);
};

const getIsCellSelected = (table: DataGridTable, rowId: string, columnId: string): boolean => {
  const ranges = table.atoms.cellSelection.get();
  if (!getHasCellRangeSelection(ranges)) {
    return false;
  }
  if (table.getIsSomeRowsSelected() && !table.atoms.rowSelection.get()[rowId]) {
    return false;
  }
  const row = table.getRowModel().rowsById[rowId];
  return row?.getAllCellsByColumnId()[columnId]?.getIsSelected() ?? false;
};

const dataGridSelectionFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridSelectionFeature", table, {
      table_clearRowSelection: { fn: () => clearRowSelection(instance) },
      table_clearSelection: {
        fn: () => {
          const focusedCell = getFocusedCellPosition(instance.atoms.cellSelection.get());
          if (focusedCell) {
            instance.setFocusedCell(focusedCell.rowId, focusedCell.columnId);
          } else {
            instance.resetCellSelection(true);
          }
          clearRowSelection(instance);
          setStateSlice(instance, "cellDragAnchor", null);
        },
      },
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
              : getCellRange(cell);
            return [...ranges.slice(0, -1), extended];
          });
        },
      },
      table_getCellDragAnchor: { fn: () => instance.atoms.cellDragAnchor.get() },
      table_getHasCellRangeSelection: {
        fn: () => getHasCellRangeSelection(instance.atoms.cellSelection.get()),
      },
      table_getIsCellSelected: {
        fn: (rowId: string, columnId: string) => getIsCellSelected(instance, rowId, columnId),
      },
      table_openContextMenu: {
        fn: ({ x, y }: { x: number; y: number }) =>
          setStateSlice(instance, "contextMenu", { open: true, x, y }),
      },
      table_selectAllDataCells: { fn: () => selectAllDataCells(instance) },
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
