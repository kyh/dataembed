import { pluralize } from "@repo/contract/text";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { RowHeight } from "@repo/contract/view/view-schema";
import {
  assignPrototypeAPIs,
  assignTableAPIs,
  cellSelectionFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  makeStateUpdater,
  metaHelper,
  rowSelectionFeature,
  rowSortingFeature,
  setStateSlice,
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
} from "./data-grid-columns.ts";
import { CANCEL, COMMIT, NO_DRAFT, transitionEdit, VALUE_SEED } from "./data-grid-edit.ts";
import type {
  EditAccess,
  EditEnd,
  EditEvent,
  EditOutcome,
  EditSeed,
  EditSession,
  EditStep,
} from "./data-grid-edit.ts";
import {
  getCellKey,
  getIsSameCell,
  getSelectionEdgePosition,
  getTabTargetCell,
  ROW_HEIGHTS,
} from "./data-grid-layout.ts";
import {
  getSelectionContext,
  getSelectionTargetCells,
  parseSelection,
  serializeSelection,
  transitionSelection,
} from "./data-grid-selection.ts";
import type { GridSelection, SelectionEvent } from "./data-grid-selection.ts";
import type {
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
} from "./data-grid-types.ts";
import {
  formatTsv,
  getEmptyCellValue,
  getIsSameCellValue,
  parsePastedCellValue,
  parseTsv,
  serializeCellValue,
  toJsonValue,
} from "./data-grid-values.ts";

const DEFAULT_ROW_HEIGHT: RowHeight = "short";
const DEFAULT_PAGE_SIZE = 10;
const HORIZONTAL_PAGE_SIZE = 5;
const ROWS_ADD_POLL_INTERVAL_MS = 100;
const ROWS_ADD_POLL_ATTEMPTS = 50;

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
  getRowSize: () => number;
  setRowHeight: (updater: Updater<RowHeight>) => void;
}

interface TableState_DataGridCellEditing {
  editSession: EditSession | null;
}

interface TableOptions_DataGridCellEditing {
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
  /**
   * The editor's text reads as no value the cell takes: a commit keeps the stored one and says
   * `problem` (what to type instead) as an error notice.
   */
  setUnreadableDraft: (problem: string) => EditOutcome;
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
  rowAdd: RowAdd;
}

interface TableOptions_DataGridData<TData extends RowData> {
  /**
   * Persists cell writes: single edits, paste, fill, clear and cut, keyed by row id. Without it
   * the grid is read-only.
   */
  onCellsUpdate?: (updates: CellUpdate[]) => void;
  /** Space on a focused cell: shows its whole value. Without it Space opens the editor, as Enter. */
  onCellPeek?: (cell: CellPosition) => void;
  /** Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y on an editable grid: redoes what `onUndo` undid. */
  onRedo?: () => void;
  /** Ctrl/Cmd+Z on an editable grid: undoes the caller's last write. Omit for no undo. */
  onUndo?: () => void;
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
  /** Status messages (copy, paste, …); `useDataGrid` shows them as sonner toasts. */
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
   * `deleted` does it clear the selection and focus the next row;
   * `kept` changes nothing, and a throw is `kept` plus an error notice.
   */
  deleteRows: (rowIds: string[]) => Promise<RowsDeleteOutcome>;
  /** Whether rows can be deleted: `onRowsDelete` is set. */
  getCanDeleteRows: () => boolean;
  getIsReadOnly: () => boolean;
  /** What an add control shows: the one row add, or `unavailable`. */
  getRowAddStatus: () => RowAddStatus;
  notify: (notice: DataGridNotice) => void;
  /** Writes cells through `onCellsUpdate`; returns the updates that were accepted. */
  updateCells: (updates: CellUpdate | CellUpdate[]) => CellUpdate[];
}

interface Cell_DataGridData {
  setValue: (value: JsonValue) => void;
}

interface TableOptions_DataGridNavigation {
  onCellFocus?: (cell: CellPosition) => void;
}

interface Table_DataGridNavigation {
  getNavigationTarget: (
    from: CellPosition,
    direction: NavigationDirection,
    options?: NavigateOptions,
  ) => CellPosition | null;
  navigate: (direction: NavigationDirection, options?: NavigateOptions) => CellPosition | null;
}

interface TableState_DataGridClipboard {
  paste: PasteState;
  pendingCut: PendingCut | null;
}

interface TableOptions_DataGridClipboard {
  /** Read at each copy, cut and paste; defaults to `navigator.clipboard`. */
  clipboard?: Pick<Clipboard, "readText" | "writeText">;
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
  /** Where a Shift-click run of checked rows starts. */
  anchorRowId: string | null;
  cellDragAnchor: CellPosition | null;
  contextMenu: ContextMenuState;
}

interface TableOptions_DataGridSelection {
  onAnchorRowIdChange?: OnChangeFn<string | null>;
  onCellDragAnchorChange?: OnChangeFn<CellPosition | null>;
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
  openContextMenu: (position: NonNullable<ContextMenuState>) => void;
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

const isDataGridTable = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
): table is DataGridTable & Table<TFeatures, TData> =>
  "dataGridDataFeature" in table.options.features;

const asDataGrid = <TFeatures extends TableFeatures, TData extends RowData>(
  table: Table<TFeatures, TData>,
) => {
  if (!isDataGridTable(table)) {
    throw new Error("Data grid features must be installed together through `dataGridFeatures`");
  }

  return table;
};

const getIsTableReadOnly = (table: DataGridTable) =>
  Boolean(table.options.readOnly) || !table.options.onCellsUpdate;

const getColumnVariant = (table: DataGridTable, columnId: string) =>
  table.getAllFlatColumnsById()[columnId]?.columnDef.meta?.cell?.variant;

const getEmptyValueForColumn = (table: DataGridTable, columnId: string) =>
  getEmptyCellValue(getColumnVariant(table, columnId));

const getCanEditColumn = (column: DataGridColumn) => {
  const { table } = column;

  if (getIsTableReadOnly(table)) {
    return false;
  }

  return getHasCustomCell(column)
    ? column.columnDef.enableCellEditing === true
    : column.columnDef.enableCellEditing !== false;
};

const getCanEditCell = (table: DataGridTable, columnId: string) => {
  const column = table.getAllFlatColumnsById()[columnId];

  return column ? getCanEditColumn(column) : false;
};

const dataGridRowHeightFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridRowHeightFeature", table, {
      table_getRowSize: { fn: () => ROW_HEIGHTS[instance.atoms.rowHeight.get()].size },
      table_setRowHeight: {
        fn: (updater: Updater<RowHeight>) => {
          setStateSlice(instance, "rowHeight", updater);
        },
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

const getEditAccess = (column: DataGridColumn) => {
  if (!getCanEditColumn(column)) {
    return "read-only" satisfies EditAccess;
  }

  return (
    column.columnDef.meta?.cell?.variant === "checkbox" ? "no-editor" : "editable"
  ) satisfies EditAccess;
};

const getCellPosition = (cell: DataGridCell) => ({
  columnId: cell.column.id,
  rowId: cell.row.id,
});

const STARTED: EditOutcome = { kind: "started" };
const DRAFTED: EditOutcome = { kind: "drafted" };
const CANCELLED: EditOutcome = { kind: "cancelled" };

const applyEditStep = (table: DataGridTable, step: EditStep) => {
  switch (step.kind) {
    case "refuse": {
      return { kind: "refused", reason: step.reason } satisfies EditOutcome;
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

      return { kind: "committed", written } satisfies EditOutcome;
    }

    case "drop": {
      setStateSlice(table, "editSession", null);
      table.notify({ message: step.problem, variant: "error" });

      if (step.move) {
        table.navigate(step.move);
      }

      return { kind: "committed", written: null } satisfies EditOutcome;
    }

    default: {
      return step satisfies never;
    }
  }
};

const runEdit = (table: DataGridTable, event: EditEvent) =>
  applyEditStep(table, transitionEdit(table.atoms.editSession.get(), event));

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
      cell_setUnreadableDraft: {
        fn: (cell: DataGridCell, problem: string) =>
          runEdit(cell.table, {
            cell: getCellPosition(cell),
            draft: { kind: "unreadable", problem },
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

    instance.atoms.cellSelection.subscribe(endOffSelection);
    instance.atoms.rowSelection.subscribe(endOffSelection);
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

const updateCells = (table: DataGridTable, updates: CellUpdate | CellUpdate[]) => {
  const updateList = Array.isArray(updates) ? updates : [updates];

  if (getIsTableReadOnly(table) || updateList.length === 0) {
    return [];
  }

  const { rowsById } = table.getCoreRowModel();
  const accepted: CellUpdate[] = [];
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
      accepted.push({ columnId, rowId, value });
    }
  }

  if (accepted.length > 0) {
    table.options.onCellsUpdate?.(accepted);
  }

  return accepted;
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

  return nextRow && columnId !== undefined && columnId !== ""
    ? { columnId, rowId: nextRow.id }
    : null;
};

const getCanDeleteRows = (table: DataGridTable) => Boolean(table.options.onRowsDelete);

const askToDeleteRows = async (
  table: DataGridTable,
  onRowsDelete: NonNullable<DataGridTable["options"]["onRowsDelete"]>,
  rows: readonly DataGridRow[],
) => {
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

    return "kept" satisfies RowsDeleteOutcome;
  }
};

const deleteRows = async (table: DataGridTable, rowIds: string[]) => {
  const { onRowsDelete } = table.options;

  if (!onRowsDelete || rowIds.length === 0) {
    return "kept" satisfies RowsDeleteOutcome;
  }

  const rowIdSet = new Set(rowIds);
  const { rows } = table.getRowModel();
  const deletedRows = rows.filter((row) => rowIdSet.has(row.id));

  if (deletedRows.length === 0) {
    return "kept" satisfies RowsDeleteOutcome;
  }

  const focusTarget = getDeleteFocusTarget(table, rows, rowIdSet);
  const session = table.atoms.editSession.get();

  if (session) {
    table.endEdit(rowIdSet.has(session.cell.rowId) ? CANCEL : COMMIT);
  }

  const outcome = await askToDeleteRows(table, onRowsDelete, deletedRows);

  if (outcome === "deleted") {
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

const runRowAdd = async <T>(table: DataGridTable, count: number, add: () => Promise<T> | T) => {
  if (table.atoms.rowAdd.get().kind === "adding") {
    return { kind: "refused" } satisfies RowAddRun<T>;
  }

  setStateSlice(table, "rowAdd", { count, kind: "adding" });

  try {
    return { kind: "done", value: await add() } satisfies RowAddRun<T>;
  } finally {
    setStateSlice(table, "rowAdd", IDLE_ROW_ADD);
  }
};

const getRowAddStatus = (table: DataGridTable) =>
  table.options.onRowAdd && !getIsTableReadOnly(table)
    ? table.atoms.rowAdd.get()
    : UNAVAILABLE_ROW_ADD;

const addOneRow = async (
  table: DataGridTable,
  onRowAdd: NonNullable<DataGridTable["options"]["onRowAdd"]>,
) => {
  try {
    const run = await runRowAdd(table, 1, onRowAdd);

    return run.kind === "done" ? run.value : null;
  } catch {
    return null;
  }
};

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
    !getIsSameCell(table.getSelection().focus, pressedAt)
  ) {
    return;
  }

  const columnId = options.columnId ?? added.columnId ?? getDataColumnIds(table)[0];

  if (columnId === undefined || columnId === "") {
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

    assignTableAPIs("dataGridDataFeature", table, {
      table_addRow: {
        fn: async (options?: { columnId?: string }) => {
          await addRow(instance, options);
        },
      },
      table_deleteRows: { fn: async (rowIds: string[]) => await deleteRows(instance, rowIds) },
      table_getCanDeleteRows: { fn: () => getCanDeleteRows(instance) },
      table_getIsReadOnly: { fn: () => getIsTableReadOnly(instance) },
      table_getRowAddStatus: { fn: () => getRowAddStatus(instance) },
      table_notify: {
        fn: (notice: DataGridNotice) => {
          notify(instance, notice);
        },
      },
      table_updateCells: {
        fn: (updates: CellUpdate | CellUpdate[]) => updateCells(instance, updates),
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: Pick<TableOptions_DataGridData<RowData>, "onRowAddChange"> = {
      onRowAddChange: makeStateUpdater("rowAdd", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({
    rowAdd: IDLE_ROW_ADD,
    ...initialState,
  }),
};

const getSteppedColumnId = (ids: string[], from: CellPosition, step: number) => {
  const columnIndex = ids.indexOf(from.columnId);

  if (columnIndex === -1) {
    return from.columnId;
  }

  const nextIndex = Math.min(ids.length - 1, Math.max(0, columnIndex + step));

  return ids[nextIndex] ?? from.columnId;
};

const getNavigationIndexes = (
  table: DataGridTable,
  from: CellPosition,
  rowIndex: number,
  direction: NavigationDirection,
  options: NavigateOptions,
) => {
  const rowCount = table.getRowModel().rows.length;
  const lastRowIndex = rowCount - 1;
  const columnIds = getDisplayColumns(table).map((column) => column.id);
  const dataColumnIds = getDataColumnIds(table);
  const firstDataColumnId = dataColumnIds[0] ?? from.columnId;
  const lastDataColumnId = dataColumnIds.at(-1) ?? from.columnId;
  const stay = { columnId: from.columnId, rowIndex };

  switch (direction) {
    case "left":
    case "right": {
      const ids = options.extend === true ? dataColumnIds : columnIds;

      return { ...stay, columnId: getSteppedColumnId(ids, from, direction === "right" ? 1 : -1) };
    }

    case "home": {
      return { ...stay, columnId: firstDataColumnId };
    }

    case "end": {
      return { ...stay, columnId: lastDataColumnId };
    }

    case "ctrl+home": {
      return { columnId: firstDataColumnId, rowIndex: 0 } satisfies {
        columnId: string;
        rowIndex: number;
      } | null;
    }

    case "ctrl+end": {
      return { columnId: lastDataColumnId, rowIndex: lastRowIndex };
    }

    case "pageleft":
    case "pageright": {
      const step = direction === "pageright" ? HORIZONTAL_PAGE_SIZE : -HORIZONTAL_PAGE_SIZE;

      return { ...stay, columnId: getSteppedColumnId(dataColumnIds, from, step) };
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
      const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;

      const steps: Record<typeof direction, number> = {
        "ctrl+down": lastRowIndex,
        "ctrl+up": -rowIndex,
        down: 1,
        pagedown: pageSize,
        pageup: -pageSize,
        up: -1,
      };

      return {
        ...stay,
        rowIndex: Math.min(lastRowIndex, Math.max(0, rowIndex + steps[direction])),
      };
    }
  }
};

const getNavigationTarget = (
  table: DataGridTable,
  from: CellPosition,
  direction: NavigationDirection,
  options: NavigateOptions = {},
) => {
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
) => {
  const selection = table.getSelection();

  if (!selection.focus) {
    return null;
  }

  if (options.extend !== true) {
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
      table_getNavigationTarget: {
        fn: (from: CellPosition, direction: NavigationDirection, options?: NavigateOptions) =>
          getNavigationTarget(instance, from, direction, options),
      },
      table_navigate: {
        fn: (direction: NavigationDirection, options?: NavigateOptions) =>
          navigate(instance, direction, options),
      },
    });
  },
};

const getClipboard = (table: DataGridTable) => table.options.clipboard ?? navigator.clipboard;

const endCut = (table: DataGridTable) => {
  if (!table.atoms.pendingCut.get()) {
    return false;
  }

  setStateSlice(table, "pendingCut", null);

  return true;
};

const serializeSelectedCells = (table: DataGridTable) => {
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
        field: serializeCellValue(value, column.columnDef.meta?.cell?.variant),
      };
    }),
  );

  const cells = lines.map((line) => line.map((entry) => entry?.cell ?? null));

  const columnIdsByRow = new Map(
    cells.map(
      (line, index) =>
        [
          rows[index]?.id ?? "",
          new Set(line.flatMap((cell) => (cell ? [cell.columnId] : []))),
        ] satisfies [string, ReadonlySet<string>],
    ),
  );

  const text = formatTsv(lines.map((line) => line.map((entry) => entry?.field ?? "")));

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

const waitForRows = async (
  table: DataGridTable,
  rowIds: readonly string[],
  isCurrent: () => boolean,
) => {
  const getIsLoaded = () => {
    const { rowsById } = table.getCoreRowModel();

    return rowIds.every((rowId) => rowsById[rowId] !== undefined);
  };

  const pollFrom = async (attempt: number) => {
    if (attempt >= ROWS_ADD_POLL_ATTEMPTS || !isCurrent() || getIsLoaded()) {
      return;
    }

    // oxlint-disable-next-line promise/avoid-new -- setTimeout has no promise form in browsers
    await new Promise((resolve) => {
      setTimeout(resolve, ROWS_ADD_POLL_INTERVAL_MS);
    });
    await pollFrom(attempt + 1);
  };

  await pollFrom(0);
};

type PasteTarget =
  | { columnIndex: number; kind: "block"; rowIndex: number; values: string[][] }
  | { cells: CellPosition[]; kind: "fill"; text: string };

const getPasteTarget = (
  table: DataGridTable,
  anchor: CellPosition,
  clipboardRows: string[][],
  dataColumnIds: string[],
) => {
  const block = {
    columnIndex: dataColumnIds.indexOf(anchor.columnId),
    kind: "block",
    rowIndex: getRowIndexById(table, anchor.rowId),
    values: clipboardRows,
  } satisfies PasteTarget;

  const singleValue = clipboardRows.length === 1 ? clipboardRows[0] : undefined;
  const text = singleValue?.length === 1 ? singleValue[0] : undefined;

  if (text === undefined) {
    return block;
  }

  const cells = getSelectionTargetCells(table).filter(
    ({ columnId, rowId }) =>
      getRowIndexById(table, rowId) !== -1 && dataColumnIds.includes(columnId),
  );

  return cells.length < 2 ? block : ({ cells, kind: "fill", text } satisfies PasteTarget);
};

interface PastePlan {
  clears: CellUpdate[];
  range: { anchor: CellPosition; focus: CellPosition } | null;
  skippedCount: number;
  unplacedCount: number;
  updates: CellUpdate[];
}

const countFields = (rows: readonly (readonly string[])[]) =>
  rows.reduce((count, row) => count + row.length, 0);

const getMovedSourceClears = (
  table: DataGridTable,
  sources: readonly CutCell[],
  updates: readonly CellUpdate[],
) => {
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

const parsePasteFor = (column: DataGridColumn | undefined, text: string) =>
  column && column.getCanEdit() && !getHasCustomCell(column)
    ? parsePastedCellValue(text, column.columnDef.meta?.cell)
    : null;

const planFill = (
  table: DataGridTable,
  target: Extract<PasteTarget, { kind: "fill" }>,
  moving: PendingCut | null,
) => {
  const columnsById = table.getAllFlatColumnsById();
  const updates: CellUpdate[] = [];
  let skippedCount = 0;

  for (const { columnId, rowId } of target.cells) {
    const parsed = parsePasteFor(columnsById[columnId], target.text);

    if (parsed) {
      updates.push({ columnId, rowId, value: parsed.value });
    } else {
      skippedCount += 1;
    }
  }

  const source = updates.length > 0 ? moving?.cells[0]?.[0] : undefined;

  return {
    clears: getMovedSourceClears(table, source ? [source] : [], updates),
    range: null,
    skippedCount,
    unplacedCount: 0,
    updates,
  } satisfies PastePlan;
};

const cellAt = (rowId: string | undefined, columnId: string | undefined) =>
  rowId === undefined || rowId === "" || columnId === undefined || columnId === ""
    ? null
    : { columnId, rowId };

const planBlock = (
  table: DataGridTable,
  target: Extract<PasteTarget, { kind: "block" }>,
  dataColumnIds: string[],
  moving: PendingCut | null,
) => {
  const { rows } = table.getRowModel();
  const columnsById = table.getAllFlatColumnsById();
  const sources: CutCell[] = [];
  const updates: CellUpdate[] = [];
  let endColumnIndex = target.columnIndex;
  let endRowIndex = target.rowIndex;
  let skippedCount = 0;
  let unplacedCount = 0;

  for (const [pasteRowIndex, pasteRow] of target.values.entries()) {
    const rowIndex = target.rowIndex + pasteRowIndex;
    const rowId = rows[rowIndex]?.id;

    if (rowId === undefined || rowId === "") {
      unplacedCount += countFields(target.values.slice(pasteRowIndex));
      break;
    }

    for (const [pasteColumnIndex, text] of pasteRow.entries()) {
      const columnIndex = target.columnIndex + pasteColumnIndex;
      const columnId = dataColumnIds[columnIndex];

      if (columnId === undefined || columnId === "") {
        unplacedCount += pasteRow.length - pasteColumnIndex;
        break;
      }

      endRowIndex = Math.max(endRowIndex, rowIndex);
      endColumnIndex = Math.max(endColumnIndex, columnIndex);

      const parsed = parsePasteFor(columnsById[columnId], text);

      if (!parsed) {
        skippedCount += 1;
        continue;
      }

      updates.push({ columnId, rowId, value: parsed.value });

      const source = moving?.cells[pasteRowIndex]?.[pasteColumnIndex];

      if (source) {
        sources.push(source);
      }
    }
  }

  const anchor = cellAt(rows[target.rowIndex]?.id, dataColumnIds[target.columnIndex]);
  const focus = cellAt(rows[endRowIndex]?.id, dataColumnIds[endColumnIndex]);

  return {
    clears: getMovedSourceClears(table, sources, updates),
    range: anchor === null || focus === null ? null : { anchor, focus },
    skippedCount,
    unplacedCount,
    updates,
  } satisfies PastePlan;
};

const getAnchoredTarget = (table: DataGridTable, anchor: CellPosition, text: string) => {
  const target = getPasteTarget(table, anchor, parseTsv(text), getDataColumnIds(table));

  return target.kind === "block" && (target.rowIndex === -1 || target.columnIndex === -1)
    ? null
    : target;
};

const applyPaste = (table: DataGridTable, target: PasteTarget, text: string) => {
  const cut = table.atoms.pendingCut.get();
  const moving = cut?.text === text.replaceAll("\r\n", "\n") ? cut : null;

  const plan: PastePlan =
    target.kind === "fill"
      ? planFill(table, target, moving)
      : planBlock(table, target, getDataColumnIds(table), moving);

  endCut(table);

  const clearKeys = new Set(plan.clears.map((clear) => getCellKey(clear.rowId, clear.columnId)));

  const written =
    plan.updates.length > 0 ? updateCells(table, [...plan.updates, ...plan.clears]) : [];

  if (plan.updates.length > 0 && plan.range) {
    table.select({ ...plan.range, type: "range" });
  }

  return {
    kind: "applied",
    moved: moving !== null,
    pastedCount: written.filter(
      (update) => !clearKeys.has(getCellKey(update.rowId, update.columnId)),
    ).length,
    skippedCount: plan.skippedCount,
    unplacedCount: plan.unplacedCount,
  } satisfies Extract<PasteOutcome, { kind: "applied" }>;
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

const okStep = (next: PasteState) => ({ kind: "ok", next }) satisfies PasteStep;
const refusedStep = (reason: PasteRefusal) => ({ kind: "refused", reason }) satisfies PasteStep;

const stepPaste = (state: PasteState, event: PasteEvent) => {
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

const runPasteStep = (table: DataGridTable, event: PasteEvent) => {
  const state = table.atoms.paste.get();
  const step = stepPaste(state, event);

  if (step.kind === "ok" && step.next !== state) {
    setStateSlice(table, "paste", step.next);
  }

  return step;
};

const getPasteNotice = (outcome: PasteOutcome) => {
  switch (outcome.kind) {
    case "applied": {
      const { moved, pastedCount, skippedCount, unplacedCount } = outcome;

      const extra = [
        skippedCount > 0 && pastedCount > 0 ? `${skippedCount} skipped` : null,
        unplacedCount > 0 ? `${unplacedCount} didn't fit` : null,
      ].filter((part) => part !== null);

      if (pastedCount > 0) {
        const done = `${pluralize(pastedCount, "cell")} ${moved ? "moved" : "pasted"}`;

        return {
          message: [done, ...extra].join(", "),
          variant: "success",
        } satisfies DataGridNotice | null;
      }

      if (skippedCount === 0) {
        return null;
      }

      const skipped = `${pluralize(skippedCount, "cell")} skipped: values don't fit the columns`;

      return {
        message: [skipped, ...extra].join(", "),
        variant: "error",
      } satisfies DataGridNotice | null;
    }

    case "confirming": {
      return null;
    }

    case "cancelled": {
      return (
        outcome.addedRowCount > 0
          ? {
              message: `Paste cancelled; ${pluralize(outcome.addedRowCount, "new row")} left empty`,
              variant: "error",
            }
          : null
      ) satisfies DataGridNotice | null;
    }

    case "refused": {
      return (
        outcome.reason === "empty-clipboard"
          ? { message: "The clipboard has no text to paste", variant: "error" }
          : null
      ) satisfies DataGridNotice | null;
    }

    case "failed": {
      return (
        outcome.step === "add-rows" ? null : { message: outcome.message, variant: "error" }
      ) satisfies DataGridNotice | null;
    }

    default: {
      return outcome satisfies never;
    }
  }
};

const finishPaste = (table: DataGridTable, outcome: PasteOutcome) => {
  const notice = getPasteNotice(outcome);

  if (notice) {
    notify(table, notice);
  }

  return outcome;
};

const getPasteAnchor = (table: DataGridTable) => {
  const { focus } = table.getSelection();

  return focus &&
    !getIsTableReadOnly(table) &&
    getIsDataColumn(table.getAllFlatColumnsById()[focus.columnId])
    ? focus
    : null;
};

const pasteCells = async (table: DataGridTable) => {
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

  const resumed = runPasteStep(table, { kind: "start" });

  if (resumed.kind === "refused") {
    return finishPaste(table, resumed);
  }

  const target = getAnchoredTarget(table, anchor, text);

  if (!target) {
    return finishPaste(table, { kind: "refused", reason: "no-target" });
  }

  const { maxRowsAdd, onRowsAdd } = table.options;

  const rowsNeeded =
    target.kind === "block"
      ? target.rowIndex + target.values.length - table.getRowModel().rows.length
      : 0;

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

const pasteAt = (table: DataGridTable, anchor: CellPosition, text: string) => {
  const target = getAnchoredTarget(table, anchor, text);

  return (
    target
      ? applyPaste(table, target, text)
      : { kind: "failed", message: "The row this paste started from is gone", step: "find-anchor" }
  ) satisfies PasteOutcome;
};

const getIsCurrentRun = (table: DataGridTable, run: symbol) => {
  const paste = table.atoms.paste.get();

  return paste.status === "adding-rows" && paste.run === run;
};

const addRowsAndPaste = async (
  table: DataGridTable,
  onRowsAdd: (count: number) => Promise<readonly string[]>,
  { anchor, rowsToAdd, text }: Extract<PasteState, { status: "confirming" }>,
  run: symbol,
) => {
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

const confirmPaste = async (table: DataGridTable, choice: PasteChoice) => {
  const asked = table.atoms.paste.get();
  const onRowsAdd = choice === "add-rows" ? table.options.onRowsAdd : undefined;

  if (onRowsAdd && asked.status === "confirming" && table.atoms.rowAdd.get().kind === "adding") {
    return finishPaste(table, { kind: "refused", reason: "busy" });
  }

  const run = Symbol("paste");
  const step = runPasteStep(table, onRowsAdd ? { kind: "add-rows", run } : { kind: "keep-rows" });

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
      table_clearSelectedCells: {
        fn: () => {
          clearSelectedCells(instance);
        },
      },
      table_confirmPaste: {
        fn: async (choice: PasteChoice) => await confirmPaste(instance, choice),
      },
      table_copySelectedCells: {
        fn: async () => {
          await writeSelectedCells(instance, false);
        },
      },
      table_cutSelectedCells: {
        fn: async () => {
          await writeSelectedCells(instance, true);
        },
      },
      table_getCutColumnIds: {
        fn: (rowId: string) => instance.atoms.pendingCut.get()?.columnIdsByRow.get(rowId),
      },
      table_pasteCells: { fn: async () => await pasteCells(instance) },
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

const select = (table: DataGridTable, event: SelectionEvent) => {
  const before = table.getSelection();
  const state = { anchorRowId: table.atoms.anchorRowId.get(), selection: before };
  const next = transitionSelection(state, event, getSelectionContext(table));

  if (next === state) {
    return before;
  }

  const { cellSelection, rowSelection } = serializeSelection(next.selection);
  table._reactivity.batch(() => {
    setStateSlice(table, "anchorRowId", next.anchorRowId);
    setStateSlice(table, "cellSelection", cellSelection);
    setStateSlice(table, "rowSelection", rowSelection);
  });

  return table.getSelection();
};

const getIsSelected = (table: DataGridTable, rowId: string, columnId?: string) => {
  const selection = table.getSelection();

  switch (selection.kind) {
    case "none": {
      return false;
    }

    case "rows": {
      const isChecked = table.getRowModel().rowsById[rowId]?.getIsSelected() ?? false;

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

const dataGridSelectionFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridSelectionFeature", table, {
      table_closeContextMenu: {
        fn: () => {
          if (instance.atoms.contextMenu.get()) {
            setStateSlice(instance, "contextMenu", null);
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
            instance.atoms.rowSelection.get(),
            instance.getRowModel().rows.map((row) => row.id),
          ),
        memoDeps: () => [
          instance.atoms.cellSelection.get(),
          instance.atoms.rowSelection.get(),
          instance.getRowModel().rows,
        ],
      },
      table_openContextMenu: {
        fn: (menu: NonNullable<ContextMenuState>) => {
          setStateSlice(instance, "contextMenu", menu);
        },
      },
      table_select: { fn: (event: SelectionEvent) => select(instance, event) },
      table_startCellDrag: {
        fn: (cell: CellPosition) => {
          setStateSlice(instance, "cellDragAnchor", cell);
        },
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridSelection = {
      onAnchorRowIdChange: makeStateUpdater("anchorRowId", table),
      onCellDragAnchorChange: makeStateUpdater("cellDragAnchor", table),
      onContextMenuChange: makeStateUpdater("contextMenu", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({
    anchorRowId: null,
    cellDragAnchor: null,
    contextMenu: null,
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
});

export type DataGridFeatures = typeof dataGridFeatures;
