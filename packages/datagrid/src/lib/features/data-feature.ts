import { pluralize } from "@repo/contract/text";
import type { JsonValue } from "@repo/contract/value/value-schema";
import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
  setStateSlice,
} from "@tanstack/react-table";
import type { OnChangeFn, RowData, TableFeature } from "@tanstack/react-table";

import { getDataColumnIds, getIsDataColumn, getRowCellValue } from "../data-grid-columns.ts";
import { CANCEL, COMMIT } from "../data-grid-edit.ts";
import { getCellKey, getIsSameCell } from "../data-grid-layout.ts";
import type {
  CellPosition,
  CellUpdate,
  DataGridNotice,
  RowAdd,
  RowAddResult,
  RowAddStatus,
  RowsDeleteOutcome,
} from "../data-grid-types.ts";
import { getIsSameCellValue, toJsonValue } from "../data-grid-values.ts";
import {
  asDataGrid,
  getCanEditCell,
  getColumnVariant,
  getIsTableReadOnly,
} from "./data-grid-table.ts";
import type { DataGridCell, DataGridRow, DataGridTable } from "./data-grid-table.ts";

export interface TableState_DataGridData {
  rowAdd: RowAdd;
}

export interface TableOptions_DataGridData<TData extends RowData> {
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

export interface Table_DataGridData {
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

export interface Cell_DataGridData {
  setValue: (value: JsonValue) => void;
}

export const notify = (table: DataGridTable, notice: DataGridNotice) => {
  table.options.onNotice?.(notice);
};

export const updateCells = (table: DataGridTable, updates: CellUpdate | CellUpdate[]) => {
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

  return nextRow && columnId !== undefined ? { columnId, rowId: nextRow.id } : null;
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

export type RowAddRun<T> = { kind: "done"; value: T } | { kind: "refused" };

export const runRowAdd = async <T>(
  table: DataGridTable,
  count: number,
  add: () => Promise<T> | T,
) => {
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

  if (columnId === undefined) {
    return;
  }

  const cell = { columnId, rowId: added.rowId };
  table.select({ anchor: cell, type: "range" });
  table.options.onCellFocus?.(cell);
};

export const dataGridDataFeature: TableFeature = {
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
