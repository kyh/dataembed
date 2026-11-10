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
  getIsSameCell,
  getRowHeightValue,
  getSelectionEdgePosition,
  getTabTargetCell,
} from "./data-grid-layout";
import {
  getSelectionContext,
  getSelectionTargetCells,
  NO_CHECKED_ROWS,
  parseSelection,
  serializeSelection,
  transitionSelection,
} from "./data-grid-selection";
import type { CheckedRows, GridSelection, SelectionEvent } from "./data-grid-selection";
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
  RowAdd,
  RowAddResult,
  RowAddStatus,
  RowsDeleteOutcome,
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
  rowAdd: RowAdd;
}

interface TableOptions_DataGridData<TData extends RowData> {
  /**
   * Persists cell writes: single edits, paste, fill, clear, cut and undo/redo, keyed by row id.
   * Without it the grid is read-only.
   */
  onCellsUpdate?: (updates: CellUpdate[]) => void;
  onCellHistoryChange?: OnChangeFn<CellHistoryState>;
  /**
   * Adds one row ("Add row", Shift+Enter, `table.addRow()`). One add runs at a time: presses while
   * it runs are refused. Return the new row's id (and optionally a column) to focus it, or `null`
   * to keep focus put; a throw keeps focus put too (the handler reports its own error).
   */
  onRowAdd?: () => Promise<RowAddResult | null> | RowAddResult | null;
  onRowAddChange?: OnChangeFn<RowAdd>;
  /**
   * Confirms, deletes and reports its own failure, then answers: only `deleted` moves the grid on,
   * and a throw keeps the rows. Every delete comes here (Ctrl+Backspace, the context menu,
   * `table.deleteRows`), read-only grid or not: deleting is a grant of its own. Omit to disable.
   */
  onRowsDelete?: (
    rowIds: string[],
    rows: TData[],
  ) => Promise<RowsDeleteOutcome> | RowsDeleteOutcome;
  /** Status messages (copy, paste, undo, …); `useDataGrid` shows them as sonner toasts. */
  onNotice?: (notice: DataGridNotice) => void;
  /** Read-only grid: selection and copy still work. */
  readOnly?: boolean;
}

interface Table_DataGridData {
  /**
   * Adds a row through `onRowAdd`, unless one is being added, then focuses `columnId` (else the
   * handler's column, else the first data column) in it, unless focus moved or an editor opened
   * meanwhile.
   */
  addRow: (options?: { columnId?: string }) => Promise<void>;
  /**
   * The one delete path: the given loaded rows, through `onRowsDelete`. Never rejects. Only on
   * `deleted` does it forget those rows' undo steps, clear the selection and focus the next row;
   * `kept` changes nothing, and a throw is `kept` plus an error notice.
   */
  deleteRows: (rowIds: string[]) => Promise<RowsDeleteOutcome>;
  /** Whether rows can be deleted: `onRowsDelete` is set. */
  getCanDeleteRows: () => boolean;
  getCanRedo: () => boolean;
  getCanUndo: () => boolean;
  getIsReadOnly: () => boolean;
  /** What an add control shows: the one row add, or `unavailable`. */
  getRowAddStatus: () => RowAddStatus;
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
   * Adds `count` empty rows when a paste needs more rows than are loaded, holding the grid's one
   * row add while they load. The paste fills the rows below the focused one, so add them after
   * the last loaded row.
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
  pasteCells: (options?: PasteCellsOptions) => Promise<void>;
  resetCutCellGrid: (defaultState?: boolean) => void;
  resetPasteDialog: (defaultState?: boolean) => void;
  setCutCellGrid: (updater: Updater<(CellPosition | null)[][]>) => void;
  setPasteDialog: (updater: Updater<PasteDialogState>) => void;
}

interface TableState_DataGridSelection {
  cellDragAnchor: CellPosition | null;
  checkedRows: CheckedRows;
  contextMenu: ContextMenuState;
}

interface TableOptions_DataGridSelection {
  onCellDragAnchorChange?: OnChangeFn<CellPosition | null>;
  onCheckedRowsChange?: OnChangeFn<CheckedRows>;
  onContextMenuChange?: OnChangeFn<ContextMenuState>;
}

interface Table_DataGridSelection {
  closeContextMenu: () => void;
  endCellDrag: () => void;
  getCellDragAnchor: () => CellPosition | null;
  /** Whether the selection highlights the row (checked), or the cell: what commands act on. */
  getIsSelected: (rowId: string, columnId?: string) => boolean;
  /** What is selected; the same object until that changes. */
  getSelection: () => GridSelection;
  openContextMenu: (position: { x: number; y: number }) => void;
  /** The one way to change the selection (`lib/data-grid-selection.ts` names the gestures). */
  select: (event: SelectionEvent) => GridSelection;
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
      table.select({ anchor: step.session.cell, type: "range" });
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
 * A focus move, a new range or a checked row commits the open edit: a guard on the selection's
 * slices ends the session once the selection is anything but its lone focused cell, so callers
 * that move focus never end sessions by hand. The guard holds because both slices are the grid's
 * own: `useDataGrid` takes neither as state.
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
    const endOffSelection = () => {
      const session = instance.atoms.editSession.get();
      if (!session) {
        return;
      }
      const selection = instance.getSelection();
      if (selection.kind !== "none" || !getIsSameCell(selection.focus, session.cell)) {
        runEdit(instance, { cell: null, end: COMMIT, kind: "end" });
      }
    };
    // Live as long as the table: the atoms belong to it.
    instance.atoms.cellSelection.subscribe(endOffSelection);
    instance.atoms.checkedRows.subscribe(endOffSelection);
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
    table.select({ cell: { columnId: first.columnId, rowId: first.rowId }, type: "focus" });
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

const getCanDeleteRows = (table: DataGridTable): boolean => Boolean(table.options.onRowsDelete);

/** `onRowsDelete`'s answer; a throw keeps the rows, with an error notice. */
const askToDeleteRows = async (
  table: DataGridTable,
  onRowsDelete: NonNullable<DataGridTable["options"]["onRowsDelete"]>,
  rows: readonly DataGridRow[],
): Promise<RowsDeleteOutcome> => {
  try {
    return await onRowsDelete(
      rows.map((row) => row.id),
      rows.map((row) => row.original),
    );
  } catch {
    notify(table, {
      message: `Couldn't delete ${pluralize(rows.length, "row")}`,
      variant: "error",
    });
    return "kept";
  }
};

const deleteRows = async (table: DataGridTable, rowIds: string[]): Promise<RowsDeleteOutcome> => {
  const { onRowsDelete } = table.options;
  if (!onRowsDelete || rowIds.length === 0) {
    return "kept";
  }
  const rowIdSet = new Set(rowIds);
  const { rows } = table.getRowModel();
  const deletedRows = rows.filter((row) => rowIdSet.has(row.id));
  if (deletedRows.length === 0) {
    return "kept";
  }
  const focusTarget = getDeleteFocusTarget(table, rows, rowIdSet);
  const session = table.atoms.editSession.get();
  if (session) {
    table.endEdit(rowIdSet.has(session.cell.rowId) ? CANCEL : COMMIT);
  }

  const outcome = await askToDeleteRows(table, onRowsDelete, deletedRows);
  if (outcome === "deleted") {
    forgetRowsInHistory(table, rowIdSet);
    table.select({ type: "clear" });
    table.select({ cell: focusTarget, type: "focus" });
    if (focusTarget) {
      table.options.onCellFocus?.(focusTarget);
    }
  }
  return outcome;
};

const IDLE_ROW_ADD: RowAdd = { kind: "idle" };
const UNAVAILABLE_ROW_ADD: RowAddStatus = { kind: "unavailable" };

type RowAddRun<T> = { kind: "done"; value: T } | { kind: "refused" };

/**
 * Holds the grid's one row add while `add` runs, or refuses while another holds it. The slot is
 * taken before the first await, so two presses in one tick start one add.
 */
const runRowAdd = async <T>(
  table: DataGridTable,
  count: number,
  add: () => Promise<T> | T,
): Promise<RowAddRun<T>> => {
  if (table.atoms.rowAdd.get().kind === "adding") {
    return { kind: "refused" };
  }
  setStateSlice(table, "rowAdd", { count, kind: "adding" });
  try {
    return { kind: "done", value: await add() };
  } finally {
    setStateSlice(table, "rowAdd", IDLE_ROW_ADD);
  }
};

const getRowAddStatus = (table: DataGridTable): RowAddStatus =>
  table.options.onRowAdd && !getIsTableReadOnly(table)
    ? table.atoms.rowAdd.get()
    : UNAVAILABLE_ROW_ADD;

/** The row `onRowAdd` added; null when refused, kept put, or failed (the handler reports why). */
const addOneRow = async (
  table: DataGridTable,
  onRowAdd: NonNullable<DataGridTable["options"]["onRowAdd"]>,
): Promise<RowAddResult | null> => {
  try {
    const run = await runRowAdd(table, 1, onRowAdd);
    return run.kind === "done" ? run.value : null;
  } catch {
    return null;
  }
};

/** Nothing focused counts as the same: an outside Add button blurs the grid as it's pressed. */
const getIsSamePosition = (a: CellPosition | null, b: CellPosition | null) =>
  a === null || b === null ? a === b : getIsSameCell(a, b);

const addRow = async (table: DataGridTable, options: { columnId?: string } = {}) => {
  const { onRowAdd } = table.options;
  if (!onRowAdd || getIsTableReadOnly(table)) {
    return;
  }
  const pressedAt = table.getSelection().focus;
  const added = await addOneRow(table, onRowAdd);
  if (
    !added ||
    table.atoms.editSession.get() ||
    !getIsSamePosition(table.getSelection().focus, pressedAt)
  ) {
    return;
  }
  const columnId = options.columnId ?? added.columnId ?? getDataColumnIds(table)[0];
  if (!columnId) {
    return;
  }
  const cell = { columnId, rowId: added.rowId };
  table.select({ anchor: cell, type: "range" });
  table.options.onCellFocus?.(cell);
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
      table_addRow: { fn: (options?: { columnId?: string }) => addRow(instance, options) },
      table_deleteRows: { fn: (rowIds: string[]) => deleteRows(instance, rowIds) },
      table_getCanDeleteRows: { fn: () => getCanDeleteRows(instance) },
      table_getCanRedo: { fn: () => getHistory().redo.length > 0 },
      table_getCanUndo: { fn: () => getHistory().undo.length > 0 },
      table_getIsReadOnly: { fn: () => getIsTableReadOnly(instance) },
      table_getRowAddStatus: { fn: () => getRowAddStatus(instance) },
      table_notify: { fn: (notice: DataGridNotice) => notify(instance, notice) },
      table_redo: { fn: () => replayHistory(instance, "redo") },
      table_undo: { fn: () => replayHistory(instance, "undo") },
      table_updateCells: {
        fn: (updates: CellUpdate | CellUpdate[]) => updateCells(instance, updates),
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: Pick<
      TableOptions_DataGridData<RowData>,
      "onCellHistoryChange" | "onRowAddChange"
    > = {
      onCellHistoryChange: makeStateUpdater("cellHistory", table),
      onRowAddChange: makeStateUpdater("rowAdd", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    cellHistory: EMPTY_HISTORY,
    rowAdd: IDLE_ROW_ADD,
    ...initialState,
  }),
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
  const selection = table.getSelection();
  if (!selection.focus) {
    return null;
  }

  if (!options.extend) {
    const target = getNavigationTarget(table, selection.focus, direction, options);
    table.select(target ? { anchor: target, type: "range" } : { type: "clear" });
    return target;
  }

  const from =
    selection.kind === "cells" ? getSelectionEdgePosition(selection.ranges) : selection.focus;
  const target = from && getNavigationTarget(table, from, direction, options);
  if (target) {
    table.select({ to: target, type: "extend" });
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

interface SerializedCells {
  cellCount: number;
  cellGrid: (CellPosition | null)[][];
  text: string;
}

/** The selection as TSV (plus the cell grid a cut needs to clear its source after pasting). */
const serializeSelectedCells = (table: DataGridTable): SerializedCells | null => {
  const cells = getSelectionTargetCells(table);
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
  const cells = getSelectionTargetCells(table);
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
  table.select({ type: "clear" });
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
  const selectedCells = getSelectionTargetCells(table);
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
    table.select({
      anchor: { columnId: anchorColumnId, rowId: anchorRowId },
      focus: { columnId: focusColumnId, rowId: focusRowId },
      type: "range",
    });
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
        const run = await runRowAdd(table, rowsNeeded, async () => {
          await onRowsAdd(rowsNeeded);
          await waitForRowCount(table, rowCount + rowsNeeded);
        });
        if (run.kind === "refused") {
          return;
        }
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

const select = (table: DataGridTable, event: SelectionEvent): GridSelection => {
  const before = table.getSelection();
  const state = { anchorRowId: table.atoms.checkedRows.get().anchorRowId, selection: before };
  const next = transitionSelection(state, event, getSelectionContext(table));
  if (next === state) {
    return before;
  }
  const { cellSelection, checkedRows } = serializeSelection(next);
  table._reactivity.batch(() => {
    setStateSlice(table, "cellSelection", cellSelection);
    setStateSlice(table, "checkedRows", checkedRows);
  });
  return table.getSelection();
};

const getIsSelected = (table: DataGridTable, rowId: string, columnId?: string): boolean => {
  const selection = table.getSelection();
  switch (selection.kind) {
    case "none": {
      return false;
    }
    case "rows": {
      const isChecked =
        table.atoms.checkedRows.get().rowIds[rowId] === true &&
        table.getRowModel().rowsById[rowId] !== undefined;
      return columnId === undefined
        ? isChecked
        : isChecked && getIsDataColumn(table.getAllFlatColumnsById()[columnId]);
    }
    case "cells": {
      const cell =
        columnId === undefined
          ? undefined
          : table.getRowModel().rowsById[rowId]?.getAllCellsByColumnId()[columnId];
      return cell?.getIsSelected() ?? false;
    }
    default: {
      return selection satisfies never;
    }
  }
};

/**
 * The grid's selection (`lib/data-grid-selection.ts`): checked rows in a `checkedRows` slice next
 * to TanStack's cell ranges, read as one `GridSelection` in which checked loaded rows win. Raw cell
 * selection writes can't make it lie: ranges are ignored while rows are checked, and the next
 * `select` overwrites them.
 */
const dataGridSelectionFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridSelectionFeature", table, {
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
      table_getCellDragAnchor: { fn: () => instance.atoms.cellDragAnchor.get() },
      table_getIsSelected: {
        fn: (rowId: string, columnId?: string) => getIsSelected(instance, rowId, columnId),
      },
      table_getSelection: {
        fn: () =>
          parseSelection(
            instance.atoms.cellSelection.get(),
            instance.atoms.checkedRows.get(),
            instance.getRowModel().rows.map((row) => row.id),
          ),
        memoDeps: () => [
          instance.atoms.cellSelection.get(),
          instance.atoms.checkedRows.get(),
          instance.getRowModel().rows,
        ],
      },
      table_openContextMenu: {
        fn: ({ x, y }: { x: number; y: number }) =>
          setStateSlice(instance, "contextMenu", { open: true, x, y }),
      },
      table_select: { fn: (event: SelectionEvent) => select(instance, event) },
      table_startCellDrag: {
        fn: (cell: CellPosition) => setStateSlice(instance, "cellDragAnchor", cell),
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridSelection = {
      onCellDragAnchorChange: makeStateUpdater("cellDragAnchor", table),
      onCheckedRowsChange: makeStateUpdater("checkedRows", table),
      onContextMenuChange: makeStateUpdater("contextMenu", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    cellDragAnchor: null,
    checkedRows: NO_CHECKED_ROWS,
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
