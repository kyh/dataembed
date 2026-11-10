import type { CellSelectionRange, CellSelectionState, RowData, Table } from "@tanstack/react-table";

import { getDataColumnIds, getDisplayColumns, getIsDataColumn } from "./data-grid-columns";
import type { DataGridFeatures } from "./data-grid-features";
import { getCellRange, getFocusedCellPosition, getIsSameCell } from "./data-grid-layout";
import type { CellPosition } from "./data-grid-types";

/**
 * The grid's selection as data: what it can be, the gestures that change it, and what commands
 * act on. `dataGridSelectionFeature` stores it and applies these transitions; every gesture goes
 * through `table.select(event)`, and every highlight and command reads `table.getSelection()`, so
 * what is highlighted is always what Delete, copy, cut and fill act on.
 */

export type NonEmpty<T> = readonly [T, ...T[]];

export const isNonEmpty = <T>(items: readonly T[]): items is NonEmpty<T> => items.length > 0;

/**
 * Checked rows win over cell ranges, and only loaded rows count. `focus` is the cell keys and
 * edits start from; a lone focused cell selects nothing, so commands act on it alone.
 */
export type GridSelection =
  | { readonly focus: CellPosition | null; readonly kind: "none" }
  | {
      /** The last range's anchor. */
      readonly focus: CellPosition;
      readonly kind: "cells";
      readonly ranges: NonEmpty<CellSelectionRange>;
    }
  | {
      readonly focus: CellPosition | null;
      readonly kind: "rows";
      /** Checked and loaded, in display order. */
      readonly rowIds: NonEmpty<string>;
    };

export type SelectionEvent =
  /** Focus moves; checked rows stay, cell ranges collapse. Focusing the focused cell is a no-op. */
  | { readonly cell: CellPosition | null; readonly type: "focus" }
  /** A plain click, arrows and Tab, a drag, a paste's result, a new row: rows uncheck. */
  | { readonly anchor: CellPosition; readonly focus?: CellPosition; readonly type: "range" }
  /** Shift-click, Shift+arrow: the active range reaches `to` (from `to` itself with no focus). */
  | { readonly to: CellPosition; readonly type: "extend" }
  /** Ctrl/Cmd-click: adds the cell, or takes it out when it is selected. */
  | { readonly cell: CellPosition; readonly type: "toggle-cell" }
  /** Ctrl/Cmd+A: every loaded data cell; focus stays. */
  | { readonly type: "all-cells" }
  /** Right-click: the selection stays when it covers the cell, else just that cell. */
  | { readonly cell: CellPosition; readonly type: "target" }
  /** A row's checkbox; `extend` checks or unchecks the run from the last row toggled. */
  | { readonly cell: CellPosition; readonly extend: boolean; readonly type: "toggle-row" }
  /** The header checkbox. */
  | { readonly checked: boolean; readonly type: "all-rows" }
  /** Escape, the action bar's close, a new query, a confirmed delete: only focus stays. */
  | { readonly type: "clear" };

/**
 * The stored half of a rows selection; `anchorRowId` is where a Shift-click run starts. It may
 * name rows that left `data`: reads count only loaded rows (`parseSelection`), and the next
 * `select` stores only those. Kept until then on purpose: a row a refetch drops and brings back
 * was never unchecked by the person, so it comes back checked.
 */
export interface CheckedRows {
  readonly anchorRowId: string | null;
  readonly rowIds: Readonly<Record<string, true>>;
}

export const NO_CHECKED_ROWS: CheckedRows = { anchorRowId: null, rowIds: {} };

interface SelectionState {
  readonly anchorRowId: string | null;
  readonly selection: GridSelection;
}

interface SelectionContext {
  readonly dataColumnIds: readonly string[];
  /** What the current selection highlights. */
  readonly isSelected: (cell: CellPosition) => boolean;
  /** Loaded rows, in display order. */
  readonly rowIds: readonly string[];
}

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;

const NONE: GridSelection = { focus: null, kind: "none" };

const getHasCellRangeSelection = (ranges: readonly CellSelectionRange[]): boolean => {
  const [range, ...rest] = ranges;
  return Boolean(
    range &&
    (rest.length > 0 ||
      range.anchorRowId !== range.focusRowId ||
      range.anchorColumnId !== range.focusColumnId),
  );
};

const noneAt = (focus: CellPosition | null): GridSelection =>
  focus === null ? NONE : { focus, kind: "none" };

/** A lone single-cell range is a focus, not a selection. */
const fromRanges = (ranges: readonly CellSelectionRange[]): GridSelection => {
  const focus = getFocusedCellPosition(ranges);
  return focus && isNonEmpty(ranges) && getHasCellRangeSelection(ranges)
    ? { focus, kind: "cells", ranges }
    : noneAt(focus);
};

const fromRows = (
  focus: CellPosition | null,
  checked: ReadonlySet<string>,
  loadedRowIds: readonly string[],
): GridSelection => {
  const rowIds = loadedRowIds.filter((rowId) => checked.has(rowId));
  return isNonEmpty(rowIds) ? { focus, kind: "rows", rowIds } : noneAt(focus);
};

/** Reads the stored slices: checked loaded rows win, and unloaded ones are dropped. */
export const parseSelection = (
  cellSelection: CellSelectionState,
  checkedRows: CheckedRows,
  loadedRowIds: readonly string[],
): GridSelection => {
  const checked = new Set(Object.keys(checkedRows.rowIds));
  const rows = fromRows(getFocusedCellPosition(cellSelection), checked, loadedRowIds);
  return rows.kind === "rows" ? rows : fromRanges(cellSelection);
};

const focusRanges = (focus: CellPosition | null): CellSelectionState =>
  focus === null ? [] : [getCellRange(focus)];

/** The two table slices a selection is stored in. */
interface StoredSelection {
  cellSelection: CellSelectionState;
  checkedRows: CheckedRows;
}

export const serializeSelection = ({ anchorRowId, selection }: SelectionState): StoredSelection => {
  switch (selection.kind) {
    case "none": {
      return {
        cellSelection: focusRanges(selection.focus),
        checkedRows: { anchorRowId, rowIds: {} },
      };
    }
    case "cells": {
      return { cellSelection: [...selection.ranges], checkedRows: { anchorRowId, rowIds: {} } };
    }
    case "rows": {
      return {
        cellSelection: focusRanges(selection.focus),
        checkedRows: {
          anchorRowId,
          rowIds: Object.fromEntries(
            selection.rowIds.map((rowId): [string, true] => [rowId, true]),
          ),
        },
      };
    }
    default: {
      return selection satisfies never;
    }
  }
};

/** Runs of adjacent checked rows, each as one cell range across the data columns. */
const rowRuns = (
  checkedRowIds: readonly string[],
  loadedRowIds: readonly string[],
  dataColumnIds: readonly string[],
): CellSelectionRange[] => {
  const [firstColumnId] = dataColumnIds;
  const lastColumnId = dataColumnIds.at(-1);
  if (!firstColumnId || !lastColumnId) {
    return [];
  }
  const checked = new Set(checkedRowIds);
  const runs: string[][] = [];
  let isPreviousChecked = false;
  for (const rowId of loadedRowIds) {
    const isChecked = checked.has(rowId);
    if (isChecked && isPreviousChecked) {
      runs.at(-1)?.push(rowId);
    } else if (isChecked) {
      runs.push([rowId]);
    }
    isPreviousChecked = isChecked;
  }
  return runs.flatMap((run) => {
    const [anchorRowId] = run;
    const focusRowId = run.at(-1);
    return anchorRowId && focusRowId
      ? [{ anchorColumnId: firstColumnId, anchorRowId, focusColumnId: lastColumnId, focusRowId }]
      : [];
  });
};

/** The selection as ranges, checked rows included (I5: Ctrl and Shift keep what rows covered). */
const getRangesOf = (selection: GridSelection, context: SelectionContext): CellSelectionRange[] => {
  switch (selection.kind) {
    case "none": {
      return focusRanges(selection.focus);
    }
    case "cells": {
      return [...selection.ranges];
    }
    case "rows": {
      return rowRuns(selection.rowIds, context.rowIds, context.dataColumnIds);
    }
    default: {
      return selection satisfies never;
    }
  }
};

const extendTo = (
  selection: GridSelection,
  to: CellPosition,
  context: SelectionContext,
): CellSelectionRange[] => {
  if (selection.kind === "cells") {
    const ranges = [...selection.ranges];
    const active = ranges.pop();
    return active
      ? [...ranges, { ...active, focusColumnId: to.columnId, focusRowId: to.rowId }]
      : [getCellRange(to)];
  }
  const runs =
    selection.kind === "rows"
      ? rowRuns(selection.rowIds, context.rowIds, context.dataColumnIds)
      : [];
  return [...runs, getCellRange(selection.focus ?? to, to)];
};

const getAllCellsRange = (context: SelectionContext): CellSelectionRange | null => {
  const [anchorRowId] = context.rowIds;
  const [anchorColumnId] = context.dataColumnIds;
  const focusRowId = context.rowIds.at(-1);
  const focusColumnId = context.dataColumnIds.at(-1);
  return anchorRowId && anchorColumnId && focusRowId && focusColumnId
    ? { anchorColumnId, anchorRowId, focusColumnId, focusRowId }
    : null;
};

/** The rows a row checkbox toggles: the clicked one, or the run from the anchor row with Shift. */
const getToggledRowIds = (
  anchorRowId: string | null,
  rowId: string,
  extend: boolean,
  loadedRowIds: readonly string[],
): readonly string[] => {
  const index = loadedRowIds.indexOf(rowId);
  const anchorIndex = extend && anchorRowId !== null ? loadedRowIds.indexOf(anchorRowId) : -1;
  return anchorIndex === -1
    ? [rowId]
    : loadedRowIds.slice(Math.min(anchorIndex, index), Math.max(anchorIndex, index) + 1);
};

const focusOn = (selection: GridSelection, cell: CellPosition | null): GridSelection => {
  if (selection.focus === cell || getIsSameCell(selection.focus, cell)) {
    return selection;
  }
  return selection.kind === "rows" ? { ...selection, focus: cell } : noneAt(cell);
};

const toggleCell = (
  selection: GridSelection,
  cell: CellPosition,
  context: SelectionContext,
): GridSelection => {
  const range = getCellRange(cell);
  const toggled: CellSelectionRange = context.isSelected(cell)
    ? { ...range, operation: "exclude" }
    : range;
  return fromRanges([...getRangesOf(selection, context), toggled]);
};

const selectAllCells = (selection: GridSelection, context: SelectionContext): GridSelection => {
  const all = getAllCellsRange(context);
  if (!all) {
    return selection;
  }
  // The focused cell stays the active (last) range, so focus doesn't jump.
  return fromRanges(selection.focus ? [all, getCellRange(selection.focus)] : [all]);
};

const checkAllRows = (
  selection: GridSelection,
  checked: boolean,
  context: SelectionContext,
): GridSelection => {
  if (context.rowIds.length === 0) {
    return selection;
  }
  return checked
    ? fromRows(selection.focus, new Set(context.rowIds), context.rowIds)
    : noneAt(selection.focus);
};

const toggleRow = (
  state: SelectionState,
  { cell, extend }: Extract<SelectionEvent, { type: "toggle-row" }>,
  context: SelectionContext,
): SelectionState => {
  const { anchorRowId, selection } = state;
  if (!context.rowIds.includes(cell.rowId)) {
    return state;
  }
  const checked = new Set(selection.kind === "rows" ? selection.rowIds : []);
  const value = !checked.has(cell.rowId);
  for (const rowId of getToggledRowIds(anchorRowId, cell.rowId, extend, context.rowIds)) {
    if (value) {
      checked.add(rowId);
    } else {
      checked.delete(rowId);
    }
  }
  return { anchorRowId: cell.rowId, selection: fromRows(cell, checked, context.rowIds) };
};

const nextSelection = (
  selection: GridSelection,
  event: Exclude<SelectionEvent, { type: "toggle-row" }>,
  context: SelectionContext,
): GridSelection => {
  switch (event.type) {
    case "focus": {
      return focusOn(selection, event.cell);
    }
    case "range": {
      return fromRanges([getCellRange(event.anchor, event.focus)]);
    }
    case "extend": {
      return fromRanges(extendTo(selection, event.to, context));
    }
    case "toggle-cell": {
      return toggleCell(selection, event.cell, context);
    }
    case "all-cells": {
      return selectAllCells(selection, context);
    }
    case "target": {
      return context.isSelected(event.cell) ? selection : noneAt(event.cell);
    }
    case "all-rows": {
      return checkAllRows(selection, event.checked, context);
    }
    case "clear": {
      return noneAt(selection.focus);
    }
    default: {
      return event satisfies never;
    }
  }
};

const step = (
  state: SelectionState,
  event: SelectionEvent,
  context: SelectionContext,
): SelectionState =>
  event.type === "toggle-row"
    ? toggleRow(state, event, context)
    : {
        anchorRowId: state.anchorRowId,
        selection: nextSelection(state.selection, event, context),
      };

const getIsSameFocus = (a: CellPosition | null, b: CellPosition | null) =>
  a === b || getIsSameCell(a, b);

const getIsSameRange = (a: CellSelectionRange, b: CellSelectionRange | undefined) =>
  b !== undefined &&
  a.anchorColumnId === b.anchorColumnId &&
  a.anchorRowId === b.anchorRowId &&
  a.focusColumnId === b.focusColumnId &&
  a.focusRowId === b.focusRowId &&
  (a.operation ?? "include") === (b.operation ?? "include");

const getIsSameSelection = (a: GridSelection, b: GridSelection): boolean => {
  if (!getIsSameFocus(a.focus, b.focus)) {
    return false;
  }
  switch (a.kind) {
    case "none": {
      return b.kind === "none";
    }
    case "cells": {
      return (
        b.kind === "cells" &&
        a.ranges.length === b.ranges.length &&
        a.ranges.every((range, index) => getIsSameRange(range, b.ranges[index]))
      );
    }
    case "rows": {
      return (
        b.kind === "rows" &&
        a.rowIds.length === b.rowIds.length &&
        a.rowIds.every((rowId, index) => rowId === b.rowIds[index])
      );
    }
    default: {
      return a satisfies never;
    }
  }
};

/** Applies a gesture; an event that changes nothing returns `state` itself. */
export const transitionSelection = (
  state: SelectionState,
  event: SelectionEvent,
  context: SelectionContext,
): SelectionState => {
  const next = step(state, event, context);
  return next.anchorRowId === state.anchorRowId &&
    getIsSameSelection(next.selection, state.selection)
    ? state
    : next;
};

export const getSelectionContext = <TData extends RowData>(
  table: GridTable<TData>,
): SelectionContext => ({
  dataColumnIds: getDataColumnIds(table),
  isSelected: (cell) => table.getIsSelected(cell.rowId, cell.columnId),
  rowIds: table.getRowModel().rows.map((row) => row.id),
});

const getRangeCells = <TData extends RowData>(table: GridTable<TData>): CellPosition[] => {
  const { rows } = table.getRowModel();
  const columns = getDisplayColumns(table);
  const cells: CellPosition[] = [];
  for (const bound of table.getCellSelectionBounds()) {
    for (const row of rows.slice(bound.minRowIndex, bound.maxRowIndex + 1)) {
      for (const column of columns.slice(bound.minColumnIndex, bound.maxColumnIndex + 1)) {
        if (getIsDataColumn(column)) {
          cells.push({ columnId: column.id, rowId: row.id });
        }
      }
    }
  }
  return cells;
};

/** The data cells a command acts on: checked rows' cells, the ranges, or the focused cell. */
export const getSelectionTargetCells = <TData extends RowData>(
  table: GridTable<TData>,
): CellPosition[] => {
  const selection = table.getSelection();
  switch (selection.kind) {
    case "none": {
      const { focus } = selection;
      return focus &&
        table.getRowModel().rowsById[focus.rowId] &&
        getIsDataColumn(table.getAllFlatColumnsById()[focus.columnId])
        ? [focus]
        : [];
    }
    case "rows": {
      const columnIds = getDataColumnIds(table);
      return selection.rowIds.flatMap((rowId) =>
        columnIds.map((columnId) => ({ columnId, rowId })),
      );
    }
    case "cells": {
      return getRangeCells(table);
    }
    default: {
      return selection satisfies never;
    }
  }
};

/** The rows a row command acts on: the checked rows, the rows the ranges touch, or focus's row. */
export const getSelectionTargetRows = <TData extends RowData>(
  table: GridTable<TData>,
): string[] => {
  const selection = table.getSelection();
  switch (selection.kind) {
    case "none": {
      return selection.focus ? [selection.focus.rowId] : [];
    }
    case "rows": {
      return [...selection.rowIds];
    }
    case "cells": {
      return [...new Set(getSelectionTargetCells(table).map((cell) => cell.rowId))];
    }
    default: {
      return selection satisfies never;
    }
  }
};
