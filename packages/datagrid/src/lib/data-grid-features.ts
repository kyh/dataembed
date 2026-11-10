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
  CutCell,
  DataGridColumnMeta,
  DataGridNotice,
  NavigationDirection,
  PasteChoice,
  PasteOutcome,
  PasteRefusal,
  PasteState,
  PendingCut,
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
const DEFAULT_CONTEXT_MENU: ContextMenuState = { open: false, x: 0, y: 0 };
const EMPTY_HISTORY: CellHistoryState = { redo: [], undo: [] };

interface NavigateOptions {
  extend?: boolean;
  pageSize?: number;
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
  paste: PasteState;
  pendingCut: PendingCut | null;
}

interface TableOptions_DataGridClipboard {
  /** Read at each copy, cut and paste; defaults to `navigator.clipboard`. */
  clipboard?: Pick<Clipboard, "readText" | "writeText">;
  enablePaste?: boolean;
  /** The most rows one paste adds; the paste dialog says what won't fit. No cap when omitted. */
  maxRowsAdd?: number;
  onPasteChange?: OnChangeFn<PasteState>;
  onPendingCutChange?: OnChangeFn<PendingCut | null>;
  /**
   * Adds up to `count` empty rows after the last loaded row when a paste needs more rows than are
   * loaded, holding the grid's one row add, and resolves with the ids it added: the paste fills
   * them once they load. It reports its own failure, like `onRowAdd`.
   */
  onRowsAdd?: (count: number) => Promise<readonly string[]>;
}

interface Table_DataGridClipboard {
  /** Ends a pending cut; whether there was one. */
  cancelCut: () => boolean;
  /** Backs out of the paste dialog, whatever it is doing: rows it already added stay empty. */
  cancelPaste: () => void;
  /**
   * Clears the selected cells to each column's empty value (Delete, Backspace, the context menu's
   * Clear), then drops a range selection and a pending cut.
   */
  clearSelectedCells: () => void;
  /** Answers the paste dialog; refused unless it is asking, so rows are added once. */
  confirmPaste: (choice: PasteChoice) => Promise<PasteOutcome>;
  copySelectedCells: () => Promise<void>;
  cutSelectedCells: () => Promise<void>;
  /** The row's cut columns while a cut is pending; the same set for the life of the cut. */
  getCutColumnIds: (rowId: string) => ReadonlySet<string> | undefined;
  /** Pastes the clipboard from the focused cell, asking first when it needs rows. */
  pasteCells: () => Promise<PasteOutcome>;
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

/** The clipboard a copy, cut or paste uses; read at call time (no `navigator` on the server). */
const getClipboard = (table: DataGridTable): Pick<Clipboard, "readText" | "writeText"> =>
  table.options.clipboard ?? navigator.clipboard;

/** Ends a pending cut; whether there was one. */
const endCut = (table: DataGridTable): boolean => {
  if (!table.atoms.pendingCut.get()) {
    return false;
  }
  setStateSlice(table, "pendingCut", null);
  return true;
};

/** The selection as TSV, with the cells and values a cut keeps to move them on paste. */
const serializeSelectedCells = (
  table: DataGridTable,
): { cellCount: number; cut: PendingCut } | null => {
  const selected = getSelectionTargetCells(table);
  if (selected.length === 0) {
    return null;
  }

  const cellKeys = new Set(selected.map((cell) => getCellKey(cell.rowId, cell.columnId)));
  const rowIds = new Set(selected.map((cell) => cell.rowId));
  const selectedColumnIds = new Set(selected.map((cell) => cell.columnId));
  const rows = table.getRowModel().rows.filter((row) => rowIds.has(row.id));
  const columns = getDisplayColumns(table).filter(
    (column) => getIsDataColumn(column) && selectedColumnIds.has(column.id),
  );

  const lines = rows.map((row) =>
    columns.map((column) => {
      if (!cellKeys.has(getCellKey(row.id, column.id))) {
        return null;
      }
      const value = getRowCellValue(row, column.id);
      return {
        cell: { columnId: column.id, rowId: row.id, value: toJsonValue(value) },
        field: quoteTsvField(serializeCellValue(value, column.columnDef.meta?.cell?.variant)),
      };
    }),
  );
  const cells = lines.map((line) => line.map((entry) => entry?.cell ?? null));
  const columnIdsByRow = new Map(
    cells.map((line, index): [string, ReadonlySet<string>] => [
      rows[index]?.id ?? "",
      new Set(line.flatMap((cell) => (cell ? [cell.columnId] : []))),
    ]),
  );
  const text = lines.map((line) => line.map((entry) => entry?.field ?? "").join("\t")).join("\n");

  return { cellCount: selected.length, cut: { cells, columnIdsByRow, text } };
};

const writeSelectedCells = async (table: DataGridTable, isCut: boolean) => {
  if (isCut && getIsTableReadOnly(table)) {
    return;
  }
  const serialized = serializeSelectedCells(table);
  if (!serialized) {
    return;
  }

  const cells = pluralize(serialized.cellCount, "cell");
  try {
    await getClipboard(table).writeText(serialized.cut.text);
    if (isCut) {
      setStateSlice(table, "pendingCut", serialized.cut);
    } else {
      endCut(table);
    }
    notify(table, {
      message: isCut ? `${cells} cut: paste to move, Esc to cancel` : `${cells} copied`,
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
  endCut(table);
  if (cleared.length > 0) {
    notify(table, { message: `${pluralize(cleared.length, "cell")} cleared`, variant: "success" });
  }
};

/** Waits until the added rows are in the core model, or the run stops being current. */
const waitForRows = async (
  table: DataGridTable,
  rowIds: readonly string[],
  isCurrent: () => boolean,
) => {
  const getIsLoaded = () => {
    const { rowsById } = table.getCoreRowModel();
    return rowIds.every((rowId) => rowsById[rowId] !== undefined);
  };
  for (
    let attempt = 0;
    attempt < ROWS_ADD_POLL_ATTEMPTS && isCurrent() && !getIsLoaded();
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
 * selection; anything else pastes from the anchor cell down and to the right.
 */
const getPasteTarget = (
  table: DataGridTable,
  anchor: CellPosition,
  clipboardRows: string[][],
  dataColumnIds: string[],
): PasteTarget => {
  const target = {
    columnIndex: dataColumnIds.indexOf(anchor.columnId),
    isFill: false,
    rowIndex: getRowIndexById(table, anchor.rowId),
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
  /** Cut cells the move empties: unwritten by this paste, and still holding their cut value. */
  clears: CellUpdate[];
  endColumnIndex: number;
  endRowIndex: number;
  skippedCount: number;
  unplacedCount: number;
  updates: CellUpdate[];
}

const countFields = (rows: readonly (readonly string[])[]): number =>
  rows.reduce((count, row) => count + row.length, 0);

/** Cut sources a move clears: each one this paste didn't write, unchanged since the cut. */
const getMovedSourceClears = (
  table: DataGridTable,
  sources: readonly CutCell[],
  updates: readonly CellUpdate[],
): CellUpdate[] => {
  const written = new Set(updates.map((update) => getCellKey(update.rowId, update.columnId)));
  const { rowsById } = table.getCoreRowModel();
  return sources.flatMap((source) => {
    const row = rowsById[source.rowId];
    const isUnchanged =
      row !== undefined &&
      getIsSameCellValue(
        getRowCellValue(row, source.columnId),
        source.value,
        getColumnVariant(table, source.columnId),
      );
    return isUnchanged && !written.has(getCellKey(source.rowId, source.columnId))
      ? [
          {
            columnId: source.columnId,
            rowId: source.rowId,
            value: getEmptyValueForColumn(table, source.columnId),
          },
        ]
      : [];
  });
};

/**
 * Parses each pasted field for its target column; fields a column can't take are skipped, fields
 * past the last row or column are unplaced. A move takes its sources by position from the cut.
 */
const planPaste = (
  table: DataGridTable,
  target: PasteTarget,
  dataColumnIds: string[],
  moving: PendingCut | null,
): PastePlan => {
  const { rows } = table.getRowModel();
  const columnsById = table.getAllFlatColumnsById();
  const sources: CutCell[] = [];
  const plan: PastePlan = {
    clears: [],
    endColumnIndex: target.columnIndex,
    endRowIndex: target.rowIndex,
    skippedCount: 0,
    unplacedCount: 0,
    updates: [],
  };

  for (const [pasteRowIndex, pasteRow] of target.values.entries()) {
    const rowIndex = target.rowIndex + pasteRowIndex;
    const rowId = rows[rowIndex]?.id;
    if (!rowId) {
      plan.unplacedCount += countFields(target.values.slice(pasteRowIndex));
      break;
    }
    for (const [pasteColumnIndex, text] of pasteRow.entries()) {
      const columnIndex = target.columnIndex + pasteColumnIndex;
      const columnId = dataColumnIds[columnIndex];
      if (!columnId) {
        plan.unplacedCount += pasteRow.length - pasteColumnIndex;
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
      const source = target.isFill
        ? moving?.cells[0]?.[0]
        : moving?.cells[pasteRowIndex]?.[pasteColumnIndex];
      if (source) {
        sources.push(source);
      }
    }
  }
  plan.clears = getMovedSourceClears(table, sources, plan.updates);
  return plan;
};

/** Where `text` lands from `anchor`; null when the anchor's row or column is gone. */
const getAnchoredTarget = (
  table: DataGridTable,
  anchor: CellPosition,
  text: string,
): PasteTarget | null => {
  const dataColumnIds = getDataColumnIds(table);
  const target = getPasteTarget(table, anchor, parseTsv(text, dataColumnIds.length), dataColumnIds);
  return target.rowIndex === -1 || target.columnIndex === -1 ? null : target;
};

/**
 * Writes the paste and a move's cleared sources in one `updateCells`, so it is one write, then
 * selects what it covered and ends the cut.
 */
const applyPaste = (
  table: DataGridTable,
  target: PasteTarget,
  text: string,
): Extract<PasteOutcome, { kind: "applied" }> => {
  const dataColumnIds = getDataColumnIds(table);
  const cut = table.atoms.pendingCut.get();
  const moving = cut?.text === text.replaceAll("\r\n", "\n") ? cut : null;
  const plan = planPaste(table, target, dataColumnIds, moving);
  endCut(table);

  if (plan.updates.length > 0) {
    updateCells(table, [...plan.updates, ...plan.clears]);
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
  }
  return {
    kind: "applied",
    moved: moving !== null,
    pastedCount: plan.updates.length,
    skippedCount: plan.skippedCount,
    unplacedCount: plan.unplacedCount,
  };
};

type PasteEvent =
  | { kind: "add-rows"; run: symbol }
  | {
      anchor: CellPosition;
      kind: "ask";
      rowsNeeded: number;
      rowsToAdd: number;
      text: string;
    }
  | { kind: "cancel" }
  | { kind: "keep-rows" }
  | { kind: "settle"; run: symbol }
  | { kind: "start" };

type PasteStep = { kind: "ok"; next: PasteState } | { kind: "refused"; reason: PasteRefusal };

const IDLE_PASTE: PasteState = { status: "idle" };

const okStep = (next: PasteState): PasteStep => ({ kind: "ok", next });
const refusedStep = (reason: PasteRefusal): PasteStep => ({ kind: "refused", reason });

/** The paste's one transition function: every legal move, and why the rest are refused. */
const stepPaste = (state: PasteState, event: PasteEvent): PasteStep => {
  switch (event.kind) {
    case "start": {
      return state.status === "idle" ? okStep(state) : refusedStep("busy");
    }
    case "ask": {
      const { anchor, rowsNeeded, rowsToAdd, text } = event;
      return state.status === "idle"
        ? okStep({ anchor, rowsNeeded, rowsToAdd, status: "confirming", text })
        : refusedStep("busy");
    }
    case "add-rows":
    case "keep-rows": {
      if (state.status !== "confirming") {
        return refusedStep(state.status === "idle" ? "nothing-waiting" : "busy");
      }
      return okStep(
        event.kind === "add-rows"
          ? { ...state, run: event.run, status: "adding-rows" }
          : IDLE_PASTE,
      );
    }
    case "cancel": {
      return okStep(IDLE_PASTE);
    }
    case "settle": {
      return state.status === "adding-rows" && state.run === event.run
        ? okStep(IDLE_PASTE)
        : refusedStep("nothing-waiting");
    }
    default: {
      return event satisfies never;
    }
  }
};

/** Steps the paste; only a step's result is ever written to the slice. */
const runPasteStep = (table: DataGridTable, event: PasteEvent): PasteStep => {
  const state = table.atoms.paste.get();
  const step = stepPaste(state, event);
  if (step.kind === "ok" && step.next !== state) {
    setStateSlice(table, "paste", step.next);
  }
  return step;
};

/** Every paste toast; null for an ending that needs none. */
const getPasteNotice = (outcome: PasteOutcome): DataGridNotice | null => {
  switch (outcome.kind) {
    case "applied": {
      const { moved, pastedCount, skippedCount, unplacedCount } = outcome;
      const extra = [
        skippedCount > 0 && pastedCount > 0 ? `${skippedCount} skipped` : null,
        unplacedCount > 0 ? `${unplacedCount} didn't fit` : null,
      ].filter((part) => part !== null);
      if (pastedCount > 0) {
        const done = `${pluralize(pastedCount, "cell")} ${moved ? "moved" : "pasted"}`;
        return { message: [done, ...extra].join(", "), variant: "success" };
      }
      if (skippedCount === 0) {
        return null;
      }
      const skipped = `${pluralize(skippedCount, "cell")} skipped: values don't fit the columns`;
      return { message: [skipped, ...extra].join(", "), variant: "error" };
    }
    case "confirming": {
      return null;
    }
    case "cancelled": {
      return outcome.addedRowCount > 0
        ? {
            message: `Paste cancelled; ${pluralize(outcome.addedRowCount, "new row")} left empty`,
            variant: "error",
          }
        : null;
    }
    case "refused": {
      return outcome.reason === "empty-clipboard"
        ? { message: "The clipboard has no text to paste", variant: "error" }
        : null;
    }
    case "failed": {
      // The host's own error toast reports a failed row add.
      return outcome.step === "add-rows" ? null : { message: outcome.message, variant: "error" };
    }
    default: {
      return outcome satisfies never;
    }
  }
};

const finishPaste = (table: DataGridTable, outcome: PasteOutcome): PasteOutcome => {
  const notice = getPasteNotice(outcome);
  if (notice) {
    notify(table, notice);
  }
  return outcome;
};

/** The focused data cell of an editable grid: where a paste lands. */
const getPasteAnchor = (table: DataGridTable): CellPosition | null => {
  const { focus } = table.getSelection();
  return focus &&
    !getIsTableReadOnly(table) &&
    getIsDataColumn(table.getAllFlatColumnsById()[focus.columnId])
    ? focus
    : null;
};

const pasteCells = async (table: DataGridTable): Promise<PasteOutcome> => {
  const anchor = getPasteAnchor(table);
  if (!anchor) {
    return finishPaste(table, { kind: "refused", reason: "no-target" });
  }
  const started = runPasteStep(table, { kind: "start" });
  if (started.kind === "refused") {
    return finishPaste(table, started);
  }

  let text: string;
  try {
    text = await getClipboard(table).readText();
  } catch (error) {
    return finishPaste(table, {
      kind: "failed",
      message: error instanceof Error ? error.message : "Couldn't read the clipboard",
      step: "read-clipboard",
    });
  }
  if (!text) {
    return finishPaste(table, { kind: "refused", reason: "empty-clipboard" });
  }
  // Another paste may have started while the clipboard was read.
  const resumed = runPasteStep(table, { kind: "start" });
  if (resumed.kind === "refused") {
    return finishPaste(table, resumed);
  }

  const target = getAnchoredTarget(table, anchor, text);
  if (!target) {
    return finishPaste(table, { kind: "refused", reason: "no-target" });
  }
  const { maxRowsAdd, onRowsAdd } = table.options;
  const rowsNeeded = target.rowIndex + target.values.length - table.getRowModel().rows.length;
  const rowsToAdd = Math.min(rowsNeeded, maxRowsAdd ?? rowsNeeded);
  if (rowsToAdd > 0 && onRowsAdd) {
    const asked = runPasteStep(table, { anchor, kind: "ask", rowsNeeded, rowsToAdd, text });
    return finishPaste(
      table,
      asked.kind === "refused" ? asked : { kind: "confirming", rowsNeeded, rowsToAdd },
    );
  }
  return finishPaste(table, applyPaste(table, target, text));
};

/** The paste of `text` from `anchor` once the rows are in: gone anchors paste nothing. */
const pasteAt = (table: DataGridTable, anchor: CellPosition, text: string): PasteOutcome => {
  // New rows that land above the anchor shift it down: it is found again by id.
  const target = getAnchoredTarget(table, anchor, text);
  return target
    ? applyPaste(table, target, text)
    : { kind: "failed", message: "The row this paste started from is gone", step: "find-anchor" };
};

const getIsCurrentRun = (table: DataGridTable, run: symbol): boolean => {
  const paste = table.atoms.paste.get();
  return paste.status === "adding-rows" && paste.run === run;
};

/**
 * Adds the rows the paste asked for, holding the grid's one row add, then pastes once they load.
 * A run cancelled meanwhile writes nothing and leaves the paste alone.
 */
const addRowsAndPaste = async (
  table: DataGridTable,
  onRowsAdd: (count: number) => Promise<readonly string[]>,
  { anchor, rowsToAdd, text }: Extract<PasteState, { status: "confirming" }>,
  run: symbol,
): Promise<PasteOutcome> => {
  const isCurrent = () => getIsCurrentRun(table, run);
  let added: RowAddRun<readonly string[]>;
  try {
    added = await runRowAdd(table, rowsToAdd, async () => {
      const rowIds = await onRowsAdd(rowsToAdd);
      await waitForRows(table, rowIds, isCurrent);
      return rowIds;
    });
  } catch (error) {
    if (!isCurrent()) {
      return finishPaste(table, { addedRowCount: 0, kind: "cancelled" });
    }
    runPasteStep(table, { kind: "settle", run });
    return finishPaste(table, {
      kind: "failed",
      message: error instanceof Error ? error.message : "Couldn't add rows",
      step: "add-rows",
    });
  }
  if (!isCurrent()) {
    const addedRowCount = added.kind === "done" ? added.value.length : 0;
    return finishPaste(table, { addedRowCount, kind: "cancelled" });
  }
  runPasteStep(table, { kind: "settle", run });
  return finishPaste(
    table,
    added.kind === "done" ? pasteAt(table, anchor, text) : { kind: "refused", reason: "busy" },
  );
};

const confirmPaste = async (table: DataGridTable, choice: PasteChoice): Promise<PasteOutcome> => {
  const asked = table.atoms.paste.get();
  const onRowsAdd = choice === "add-rows" ? table.options.onRowsAdd : undefined;
  // A row add already running holds the grid's one add: Continue waits for it.
  if (onRowsAdd && asked.status === "confirming" && table.atoms.rowAdd.get().kind === "adding") {
    return finishPaste(table, { kind: "refused", reason: "busy" });
  }
  const run = Symbol("paste");
  const step = runPasteStep(table, onRowsAdd ? { kind: "add-rows", run } : { kind: "keep-rows" });
  // Only a confirming paste takes a choice; the check narrows `asked`.
  if (step.kind === "refused" || asked.status !== "confirming") {
    return finishPaste(table, {
      kind: "refused",
      reason: step.kind === "refused" ? step.reason : "nothing-waiting",
    });
  }
  return onRowsAdd
    ? await addRowsAndPaste(table, onRowsAdd, asked, run)
    : finishPaste(table, pasteAt(table, asked.anchor, asked.text));
};

/**
 * Copy, cut, clear and paste. A cut is a `PendingCut` until a paste, copy, clear or Escape ends
 * it; a paste that needs rows asks first (`paste` is `confirming`), then adds them once.
 */
const dataGridClipboardFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridClipboardFeature", table, {
      table_cancelCut: { fn: () => endCut(instance) },
      table_cancelPaste: {
        fn: () => {
          runPasteStep(instance, { kind: "cancel" });
        },
      },
      table_clearSelectedCells: { fn: () => clearSelectedCells(instance) },
      table_confirmPaste: { fn: (choice: PasteChoice) => confirmPaste(instance, choice) },
      table_copySelectedCells: { fn: () => writeSelectedCells(instance, false) },
      table_cutSelectedCells: { fn: () => writeSelectedCells(instance, true) },
      table_getCutColumnIds: {
        fn: (rowId: string) => instance.atoms.pendingCut.get()?.columnIdsByRow.get(rowId),
      },
      table_pasteCells: { fn: () => pasteCells(instance) },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridClipboard = {
      onPasteChange: makeStateUpdater("paste", table),
      onPendingCutChange: makeStateUpdater("pendingCut", table),
    };
    return options;
  },
  getInitialState: (initialState) => ({
    paste: IDLE_PASTE,
    pendingCut: null,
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
