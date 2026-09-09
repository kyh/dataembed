"use client";

import { functionalUpdate, useTable } from "@tanstack/react-table";
import type {
  RowData,
  Column,
  ColumnDef,
  ColumnFiltersState,
  Row,
  RowSelectionState,
  SortingState,
  TableMeta,
  TableOptions,
  TableState,
  Updater,
} from "@tanstack/react-table";
import { useDirection } from "@base-ui/react/direction-provider";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { Virtualizer } from "@tanstack/react-virtual";
import * as React from "react";
import { toast } from "sonner";
import { z } from "zod";

import { dataGridFeatures } from "../lib/data-grid-features";
import type { DataGridFeatures } from "../lib/data-grid-features";
import { useAsRef } from "./use-as-ref";
import { useIsomorphicLayoutEffect } from "./use-isomorphic-layout-effect";
import {
  fileCellDataSchema,
  getCellKey,
  getIsInPopover,
  getRowHeightValue,
  getScrollDirection,
  matchSelectOption,
  parseCellKey,
  scrollCellIntoView,
} from "../lib/data-grid";
import type {
  CellOpts,
  CellPosition,
  CellSelectOption,
  CellUpdate,
  CellValue,
  Direction,
  FileCellData,
  NavigationDirection,
  RowHeightValue,
  SearchState,
} from "../lib/data-grid-types";
import { useDataGridStore } from "../stores/data-grid-store";
import type { DataGridStore } from "../stores/data-grid-store";
import { useShallow } from "zustand/react/shallow";

const DEFAULT_ROW_HEIGHT = "short";
const OVERSCAN = 6;
const VIEWPORT_OFFSET = 1;
const HORIZONTAL_PAGE_SIZE = 5;
const SCROLL_SYNC_RETRY_COUNT = 16;
const SCROLL_SYNC_RETRY_MS = 50;
const ROW_SYNC_ATTEMPTS = 50;
const ROW_SYNC_INTERVAL_MS = 100;
const DEFAULT_PAGE_SIZE = 10;
const MIN_COLUMN_SIZE = 60;
const MAX_COLUMN_SIZE = 800;
const SEARCH_SHORTCUT_KEY = "f";
const NON_NAVIGABLE_COLUMN_IDS = new Set(["select", "actions"]);

const DOMAIN_REGEX = /^[\w.-]+\.[a-z]{2,}(?:\/\S*)?$/iu;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}.*)?$/u;
type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
const ARROW_KEYS = new Set<string>(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const isArrowKey = (key: string): key is ArrowKey => ARROW_KEYS.has(key);
// Shift extends the selection by one cell or to the row's edge; paging keys re-select in place.
const SHIFT_EXTENDABLE_DIRECTIONS = new Set<NavigationDirection>([
  "up",
  "down",
  "left",
  "right",
  "home",
  "end",
]);
const TRUTHY_BOOLEANS = new Set(["true", "1", "yes", "checked"]);
const VALID_BOOLEANS = new Set(["true", "false", "1", "0", "yes", "no", "checked", "unchecked"]);

interface UseDataGridProps<TData extends RowData> extends Omit<
  TableOptions<DataGridFeatures, TData>,
  // `features` is supplied by the hook, not the caller: every grid shares one
  // feature set, and the hook's own type annotations depend on it.
  "pageCount" | "features"
> {
  onDataChange?: (data: TData[]) => void;
  onRowAdd?: (
    event?: React.MouseEvent<HTMLDivElement>,
  ) => Partial<CellPosition> | Promise<Partial<CellPosition> | null> | null;
  onRowsAdd?: (count: number) => void | Promise<void>;
  onRowsDelete?: (rows: TData[], rowIndices: number[]) => void | Promise<void>;
  onPaste?: (updates: CellUpdate[]) => void | Promise<void>;
  onFilesUpload?: (params: {
    files: File[];
    rowIndex: number;
    columnId: string;
  }) => Promise<FileCellData[]>;
  onFilesDelete?: (params: {
    fileIds: string[];
    rowIndex: number;
    columnId: string;
  }) => void | Promise<void>;
  onColumnUpdate?: (
    columnId: string,
    updates: Partial<{
      label: string;
      variant: CellOpts["variant"];
    }>,
  ) => void;
  onColumnDelete?: (columnId: string) => void;
  /**
   * Cells to render in the generating/shimmer state, keyed by
   * `${rowId}:${columnId}` (see getCellKey). Keyed by row id — not row
   * index — so the mapping survives sorting and filtering.
   */
  pendingCells?: Set<string>;
  rowHeight?: RowHeightValue;
  onRowHeightChange?: (rowHeight: RowHeightValue) => void;
  overscan?: number;
  dir?: Direction;
  autoFocus?: boolean | Partial<CellPosition>;
  enableColumnSelection?: boolean;
  enableSingleCellSelection?: boolean;
  enableSearch?: boolean;
  enablePaste?: boolean;
  readOnly?: boolean;
}

const countCells = (count: number): string => `${count} cell${count === 1 ? "" : "s"}`;

const sleep = (ms: number): Promise<void> =>
  // oxlint-disable-next-line promise/avoid-new -- the browser has no promise-returning timer; this is the one wrapper.
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const nextFrame = (): Promise<void> =>
  // oxlint-disable-next-line promise/avoid-new -- requestAnimationFrame is callback-only; this is the one wrapper.
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

const getColumnIds = <TData extends RowData>(
  columns: UseDataGridProps<TData>["columns"],
): string[] =>
  columns.flatMap((c) => {
    if (c.id) {
      return [c.id];
    }
    if ("accessorKey" in c) {
      const key = String(c.accessorKey);
      return key ? [key] : [];
    }
    return [];
  });

const getEmptyCellValue = (variant: CellOpts["variant"] | undefined): CellValue => {
  if (variant === "multi-select" || variant === "file") {
    return [];
  }
  if (variant === "number" || variant === "date") {
    return null;
  }
  if (variant === "checkbox") {
    return false;
  }
  return "";
};

const getClearUpdates = <TData extends RowData>(
  cellKeys: Iterable<string>,
  tableColumns: Column<DataGridFeatures, TData, unknown>[],
): CellUpdate[] => {
  const updates: CellUpdate[] = [];
  for (const cellKey of cellKeys) {
    const { rowIndex, columnId } = parseCellKey(cellKey);
    const column = tableColumns.find((c) => c.id === columnId);
    updates.push({
      columnId,
      rowIndex,
      value: getEmptyCellValue(column?.columnDef.meta?.cell?.variant),
    });
  }
  return updates;
};

const getSelectedCellKeys = ({
  focusedCell,
  selectionState,
}: Pick<DataGridStore, "focusedCell" | "selectionState">): string[] | undefined => {
  if (selectionState.selectedCells.size) {
    return [...selectionState.selectedCells];
  }
  if (!focusedCell) {
    return;
  }
  return [getCellKey(focusedCell.rowIndex, focusedCell.columnId)];
};

const serializeCellsToTsv = <TData extends RowData>(
  cellKeys: string[],
  rows: Row<DataGridFeatures, TData>[],
): string => {
  const selectedColumnIds: string[] = [];
  for (const cellKey of cellKeys) {
    const { columnId } = parseCellKey(cellKey);
    if (columnId && !selectedColumnIds.includes(columnId)) {
      selectedColumnIds.push(columnId);
    }
  }

  const cellData = new Map<string, string>();
  const rowIndices = new Set<number>();
  const colIndices = new Set<number>();
  for (const cellKey of cellKeys) {
    const { rowIndex, columnId } = parseCellKey(cellKey);
    rowIndices.add(rowIndex);
    const colIndex = selectedColumnIds.indexOf(columnId);
    if (colIndex !== -1) {
      colIndices.add(colIndex);
    }

    const row = rows[rowIndex];
    const cell = row?.getVisibleCells().find((c) => c.column.id === columnId);
    if (!cell) {
      continue;
    }
    const value = cell.getValue();
    const cellVariant = cell.column.columnDef.meta?.cell?.variant;
    let serializedValue = "";
    if (cellVariant === "file" || cellVariant === "multi-select") {
      serializedValue = value ? JSON.stringify(value) : "";
    } else if (value instanceof Date) {
      serializedValue = value.toISOString();
    } else {
      serializedValue = String(value ?? "");
    }
    cellData.set(cellKey, serializedValue);
  }

  const sortedRowIndices = [...rowIndices].toSorted((a, b) => a - b);
  const sortedColumnIds = [...colIndices]
    .toSorted((a, b) => a - b)
    .map((i) => selectedColumnIds[i]);

  return sortedRowIndices
    .map((rowIndex) =>
      sortedColumnIds.map((columnId) => cellData.get(`${rowIndex}:${columnId}`) ?? "").join("\t"),
    )
    .join("\n");
};

type PastedCell = { kind: "skip" } | { kind: "value"; value: CellValue };

const SKIP_CELL: PastedCell = { kind: "skip" };
const pasted = (value: CellValue): PastedCell => ({ kind: "value", value });

const parsePastedNumber = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted(null);
  }
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- pasted numbers carry suffixes ("12%", "3px"); keep the leading number rather than rejecting the cell.
  const num = Number.parseFloat(pastedValue);
  return Number.isNaN(num) ? SKIP_CELL : pasted(num);
};

const parsePastedCheckbox = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted(false);
  }
  const lower = pastedValue.toLowerCase();
  return VALID_BOOLEANS.has(lower) ? pasted(TRUTHY_BOOLEANS.has(lower)) : SKIP_CELL;
};

const parsePastedDate = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted(null);
  }
  const date = new Date(pastedValue);
  return Number.isNaN(date.getTime()) ? SKIP_CELL : pasted(date);
};

const parsePastedSelect = (pastedValue: string, options: CellSelectOption[]): PastedCell => {
  if (!pastedValue) {
    return pasted("");
  }
  const matched = matchSelectOption(pastedValue, options);
  return matched ? pasted(matched) : SKIP_CELL;
};

const parsePastedStringList = (pastedValue: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(pastedValue);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.flatMap((v) => {
      const item = z.string().safeParse(v);
      return item.success ? [item.data] : [];
    });
  } catch {
    return pastedValue ? pastedValue.split(",").map((v) => v.trim()) : [];
  }
};

const parsePastedMultiSelect = (pastedValue: string, options: CellSelectOption[]): PastedCell => {
  const values = parsePastedStringList(pastedValue);
  const validated = values.flatMap((v) => {
    const matched = matchSelectOption(v, options);
    return matched ? [matched] : [];
  });
  return values.length > 0 && validated.length === 0 ? SKIP_CELL : pasted(validated);
};

const parsePastedFiles = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted([]);
  }
  try {
    const parsed: unknown = JSON.parse(pastedValue);
    if (!Array.isArray(parsed)) {
      return SKIP_CELL;
    }
    const validFiles = parsed.flatMap((item) => {
      const file = fileCellDataSchema.safeParse(item);
      return file.success ? [file.data] : [];
    });
    return parsed.length > 0 && validFiles.length === 0 ? SKIP_CELL : pasted(validFiles);
  } catch {
    return SKIP_CELL;
  }
};

const parsePastedUrl = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted("");
  }
  const [firstChar] = pastedValue;
  if (firstChar === "[" || firstChar === "{") {
    return SKIP_CELL;
  }
  return URL.canParse(pastedValue) || DOMAIN_REGEX.test(pastedValue)
    ? pasted(pastedValue)
    : SKIP_CELL;
};

const parsePastedStructuredText = (pastedValue: string): string => {
  try {
    const parsed: unknown = JSON.parse(pastedValue);
    const fileList = z.array(fileCellDataSchema).min(1).safeParse(parsed);
    if (fileList.success) {
      return fileList.data.map((f) => f.name).join(", ");
    }
    const stringList = z.array(z.string()).safeParse(parsed);
    if (stringList.success) {
      return stringList.data.join(", ");
    }
    const booleanValue = z.boolean().safeParse(parsed);
    if (booleanValue.success) {
      return booleanValue.data ? "Checked" : "Unchecked";
    }
    return pastedValue;
  } catch {
    const lower = pastedValue.toLowerCase();
    if (lower === "true") {
      return "Checked";
    }
    if (lower === "false") {
      return "Unchecked";
    }
    return pastedValue;
  }
};

const parsePastedText = (pastedValue: string): PastedCell => {
  if (!pastedValue) {
    return pasted("");
  }
  if (ISO_DATE_REGEX.test(pastedValue)) {
    const date = new Date(pastedValue);
    if (!Number.isNaN(date.getTime())) {
      return pasted(date.toLocaleDateString());
    }
  }
  const [firstChar] = pastedValue;
  const looksStructured =
    firstChar === "[" || firstChar === "{" || firstChar === "t" || firstChar === "f";
  return pasted(looksStructured ? parsePastedStructuredText(pastedValue) : pastedValue);
};

const parsePastedValue = (pastedValue: string, cellOpts: CellOpts | undefined): PastedCell => {
  if (!cellOpts) {
    return parsePastedText(pastedValue);
  }
  switch (cellOpts.variant) {
    case "number": {
      return parsePastedNumber(pastedValue);
    }
    case "checkbox": {
      return parsePastedCheckbox(pastedValue);
    }
    case "date": {
      return parsePastedDate(pastedValue);
    }
    case "select": {
      return parsePastedSelect(pastedValue, cellOpts.options);
    }
    case "multi-select": {
      return parsePastedMultiSelect(pastedValue, cellOpts.options);
    }
    case "file": {
      return parsePastedFiles(pastedValue);
    }
    case "url": {
      return parsePastedUrl(pastedValue);
    }
    default: {
      return parsePastedText(pastedValue);
    }
  }
};

interface PasteResult {
  cellsSkipped: number;
  endColIndex: number;
  endRowIndex: number;
  updates: CellUpdate[];
}

const buildPasteUpdates = <TData extends RowData>(params: {
  columnMap: Map<string, Column<DataGridFeatures, TData, unknown>>;
  navigableColumnIds: string[];
  pastedData: string[][];
  rowCount: number;
  startColIndex: number;
  startRowIndex: number;
}): PasteResult => {
  const { columnMap, navigableColumnIds, pastedData, rowCount, startColIndex, startRowIndex } =
    params;
  const updates: CellUpdate[] = [];
  let cellsSkipped = 0;
  let endRowIndex = startRowIndex;
  let endColIndex = startColIndex;

  for (const [pasteRowIdx, pasteRow] of pastedData.entries()) {
    const targetRowIndex = startRowIndex + pasteRowIdx;
    if (targetRowIndex >= rowCount) {
      break;
    }

    for (const [pasteColIdx, pastedValue] of pasteRow.entries()) {
      const targetColIndex = startColIndex + pasteColIdx;
      if (targetColIndex >= navigableColumnIds.length) {
        break;
      }
      const targetColumnId = navigableColumnIds[targetColIndex];
      if (!targetColumnId) {
        continue;
      }

      const parsed = parsePastedValue(
        pastedValue,
        columnMap.get(targetColumnId)?.columnDef.meta?.cell,
      );
      endRowIndex = Math.max(endRowIndex, targetRowIndex);
      endColIndex = Math.max(endColIndex, targetColIndex);
      if (parsed.kind === "skip") {
        cellsSkipped += 1;
        continue;
      }
      updates.push({ columnId: targetColumnId, rowIndex: targetRowIndex, value: parsed.value });
    }
  }

  return { cellsSkipped, endColIndex, endRowIndex, updates };
};

const getTargetRowIndex = (
  direction: NavigationDirection,
  rowIndex: number,
  rowCount: number,
  pageSize: number,
): number => {
  switch (direction) {
    case "up": {
      return Math.max(0, rowIndex - 1);
    }
    case "down": {
      return Math.min(rowCount - 1, rowIndex + 1);
    }
    case "ctrl+up":
    case "ctrl+home": {
      return 0;
    }
    case "ctrl+down":
    case "ctrl+end": {
      return Math.max(0, rowCount - 1);
    }
    case "pageup": {
      return Math.max(0, rowIndex - pageSize);
    }
    case "pagedown": {
      return Math.min(rowCount - 1, rowIndex + pageSize);
    }
    default: {
      return rowIndex;
    }
  }
};

const getPagedColumnId = (
  columnIds: string[],
  colIndex: number,
  delta: number,
): string | undefined => {
  const lastIndex = columnIds.length - 1;
  if (delta < 0) {
    if (colIndex <= 0) {
      return;
    }
    return columnIds[Math.max(0, colIndex + delta)];
  }
  if (colIndex >= lastIndex) {
    return;
  }
  return columnIds[Math.min(lastIndex, colIndex + delta)];
};

const getTargetColumnId = (
  direction: NavigationDirection,
  columnId: string,
  columnIds: string[],
  isRtl: boolean,
): string => {
  const colIndex = columnIds.indexOf(columnId);
  const step = isRtl ? -1 : 1;
  switch (direction) {
    case "left": {
      return columnIds[colIndex - step] ?? columnId;
    }
    case "right": {
      return columnIds[colIndex + step] ?? columnId;
    }
    case "home":
    case "ctrl+home": {
      return columnIds[0] ?? columnId;
    }
    case "end":
    case "ctrl+end": {
      return columnIds.at(-1) ?? columnId;
    }
    case "pageleft": {
      return getPagedColumnId(columnIds, colIndex, -HORIZONTAL_PAGE_SIZE) ?? columnId;
    }
    case "pageright": {
      return getPagedColumnId(columnIds, colIndex, HORIZONTAL_PAGE_SIZE) ?? columnId;
    }
    default: {
      return columnId;
    }
  }
};

const getNavigationTarget = (params: {
  columnId: string;
  columnIds: string[];
  direction: NavigationDirection;
  isRtl: boolean;
  pageSize: number;
  rowCount: number;
  rowIndex: number;
}): CellPosition => ({
  columnId: getTargetColumnId(params.direction, params.columnId, params.columnIds, params.isRtl),
  rowIndex: getTargetRowIndex(params.direction, params.rowIndex, params.rowCount, params.pageSize),
});

const getScrollAlign = (direction: NavigationDirection): "start" | "end" | "center" => {
  switch (direction) {
    case "up":
    case "pageup":
    case "ctrl+up":
    case "ctrl+home": {
      return "start";
    }
    case "down":
    case "pagedown":
    case "ctrl+down":
    case "ctrl+end": {
      return "end";
    }
    default: {
      return "center";
    }
  }
};

const VERTICAL_DIRECTIONS = new Set<NavigationDirection>([
  "up",
  "down",
  "pageup",
  "pagedown",
  "ctrl+up",
  "ctrl+down",
  "ctrl+home",
  "ctrl+end",
]);
const DOWNWARD_DIRECTIONS = new Set<NavigationDirection>([
  "down",
  "pagedown",
  "ctrl+down",
  "ctrl+end",
]);

interface ViewportBounds {
  bottom: number;
  top: number;
}

// The sticky header and footer cover the container's edges.
const getViewportBounds = (
  container: HTMLDivElement,
  header: HTMLDivElement | null,
  footer: HTMLDivElement | null,
): ViewportBounds => {
  const containerRect = container.getBoundingClientRect();
  const headerHeight = header?.getBoundingClientRect().height ?? 0;
  const footerHeight = footer?.getBoundingClientRect().height ?? 0;
  return {
    bottom: containerRect.bottom - footerHeight - VIEWPORT_OFFSET,
    top: containerRect.top + headerHeight + VIEWPORT_OFFSET,
  };
};

// Without a direction, the row's own offscreen edge decides which way to scroll.
const scrollRowIntoView = (
  container: HTMLDivElement,
  targetRow: HTMLDivElement,
  bounds: ViewportBounds,
  direction?: NavigationDirection,
): boolean => {
  const rowRect = targetRow.getBoundingClientRect();
  if (rowRect.top >= bounds.top && rowRect.bottom <= bounds.bottom) {
    return false;
  }
  const scrollDown = direction ? DOWNWARD_DIRECTIONS.has(direction) : rowRect.top >= bounds.top;
  if (scrollDown) {
    container.scrollTop += rowRect.bottom - bounds.bottom;
  } else {
    container.scrollTop -= bounds.top - rowRect.top;
  }
  return true;
};

const mergeCellUpdates = <TData extends RowData>(
  currentData: readonly TData[],
  rows: Row<DataGridFeatures, TData>[] | undefined,
  updates: CellUpdate[],
): TData[] => {
  // A sorted/filtered view maps a visual row back to its source index.
  const getSourceRowIndex = (rowIndex: number): number | undefined => {
    if (!rows) {
      return rowIndex;
    }
    const row = rows[rowIndex];
    if (!row) {
      return;
    }
    const originalRowIndex = currentData.indexOf(row.original);
    return originalRowIndex === -1 ? rowIndex : originalRowIndex;
  };

  const rowUpdatesMap = new Map<number, Omit<CellUpdate, "rowIndex">[]>();
  for (const update of updates) {
    const targetIndex = getSourceRowIndex(update.rowIndex);
    if (targetIndex === undefined) {
      continue;
    }
    const existingUpdates = rowUpdatesMap.get(targetIndex) ?? [];
    existingUpdates.push({ columnId: update.columnId, value: update.value });
    rowUpdatesMap.set(targetIndex, existingUpdates);
  }

  const tableRowCount = rows?.length ?? currentData.length;
  // SAFETY: a row index past the current data snapshot has no source row;
  // an empty object stands in for the missing TData row.
  const emptyRow = {} as TData;
  const newData: TData[] = [];

  for (let i = 0; i < tableRowCount; i += 1) {
    const rowUpdates = rowUpdatesMap.get(i);
    const baseRow = currentData[i] ?? rows?.[i]?.original ?? emptyRow;
    if (!rowUpdates) {
      newData.push(baseRow);
      continue;
    }
    const merged: Record<string, CellValue> = {};
    for (const { columnId, value } of rowUpdates) {
      merged[columnId] = value;
    }
    // SAFETY: grid rows key their cells by column id, so overwriting
    // only cell fields keeps the merged object a TData row.
    newData.push({ ...baseRow, ...merged } as TData);
  }
  return newData;
};

// v9 models selection as `Record<string, true>`: a deselected row is an
// absent key, not a `false` value.
const setRowsSelected = (
  selection: RowSelectionState,
  rowIds: string[],
  selected: boolean,
): RowSelectionState => {
  if (selected) {
    return { ...selection, ...Object.fromEntries(rowIds.map((id): [string, true] => [id, true])) };
  }
  const removed = new Set(rowIds);
  return Object.fromEntries(Object.entries(selection).filter(([id]) => !removed.has(id)));
};

const getHasSelections = (state: Pick<DataGridStore, "rowSelection" | "selectionState">): boolean =>
  state.selectionState.selectedCells.size > 0 || Object.keys(state.rowSelection).length > 0;

const getColumnSizeVars = <TData extends RowData>(
  table: ReturnType<typeof useTable<DataGridFeatures, TData>>,
) => {
  const colSizes: Record<string, number> = {};
  for (const header of table.getFlatHeaders()) {
    colSizes[`--header-${header.id}-size`] = header.getSize();
    colSizes[`--col-${header.column.id}-size`] = header.column.getSize();
  }
  return colSizes;
};

const getRowIndicesToDelete = <TData extends RowData>(
  state: Pick<DataGridStore, "focusedCell" | "rowSelection" | "selectionState">,
  rows: Row<DataGridFeatures, TData>[],
): number[] => {
  const rowIndices = new Set<number>();
  if (Object.keys(state.rowSelection).length > 0) {
    for (const row of rows) {
      if (state.rowSelection[row.id]) {
        rowIndices.add(row.index);
      }
    }
  } else if (state.selectionState.selectedCells.size > 0) {
    for (const cellKey of state.selectionState.selectedCells) {
      rowIndices.add(parseCellKey(cellKey).rowIndex);
    }
  } else if (state.focusedCell) {
    rowIndices.add(state.focusedCell.rowIndex);
  }
  return [...rowIndices];
};

interface KeyModifiers {
  altKey: boolean;
  isCtrlPressed: boolean;
  isRtl: boolean;
  shiftKey: boolean;
}

const getVerticalArrowDirection = (
  axis: "up" | "down",
  { altKey, isCtrlPressed, shiftKey }: KeyModifiers,
): NavigationDirection => {
  if (altKey && !isCtrlPressed && !shiftKey) {
    return axis === "up" ? "pageup" : "pagedown";
  }
  if (isCtrlPressed && !shiftKey) {
    return axis === "up" ? "ctrl+up" : "ctrl+down";
  }
  return axis;
};

const getTabDirection = ({ isRtl, shiftKey }: KeyModifiers): NavigationDirection => {
  const forward = isRtl ? "left" : "right";
  const backward = isRtl ? "right" : "left";
  return shiftKey ? backward : forward;
};

const getKeyboardDirection = (key: string, modifiers: KeyModifiers): NavigationDirection | null => {
  const { altKey, isCtrlPressed, shiftKey } = modifiers;
  switch (key) {
    case "ArrowUp": {
      return getVerticalArrowDirection("up", modifiers);
    }
    case "ArrowDown": {
      return getVerticalArrowDirection("down", modifiers);
    }
    case "ArrowLeft": {
      return isCtrlPressed && !shiftKey ? "home" : "left";
    }
    case "ArrowRight": {
      return isCtrlPressed && !shiftKey ? "end" : "right";
    }
    case "Home": {
      return isCtrlPressed ? "ctrl+home" : "home";
    }
    case "End": {
      return isCtrlPressed ? "ctrl+end" : "end";
    }
    case "PageUp": {
      return altKey ? "pageleft" : "pageup";
    }
    case "PageDown": {
      return altKey ? "pageright" : "pagedown";
    }
    case "Tab": {
      return getTabDirection(modifiers);
    }
    default: {
      return null;
    }
  }
};

const useDataGrid = <TData extends RowData>({
  data,
  columns,
  rowHeight: rowHeightProp = DEFAULT_ROW_HEIGHT,
  overscan = OVERSCAN,
  dir: dirProp,
  initialState,
  pendingCells,
  ...props
}: UseDataGridProps<TData>) => {
  const contextDir = useDirection();
  const dir = dirProp ?? contextDir;

  const isFirefox = React.useSyncExternalStore(
    React.useCallback(
      () => () => {
        /* empty */
      },
      [],
    ),
    React.useCallback(() => {
      if (typeof window === "undefined" || typeof navigator === "undefined") {
        return false;
      }
      return navigator.userAgent.includes("Firefox");
    }, []),
    React.useCallback(() => false, []),
  );

  const dataGridRef = React.useRef<HTMLDivElement>(null);
  const tableRef = React.useRef<ReturnType<typeof useTable<DataGridFeatures, TData>>>(null);
  const rowVirtualizerRef = React.useRef<Virtualizer<HTMLDivElement, Element>>(null);
  const headerRef = React.useRef<HTMLDivElement>(null);
  const rowMapRef = React.useRef<Map<number, HTMLDivElement>>(new Map());
  const cellMapRef = React.useRef<Map<string, HTMLDivElement>>(new Map());
  const footerRef = React.useRef<HTMLDivElement>(null);
  const focusGuardRef = React.useRef(false);
  const visualRowIndexCacheRef = React.useRef<{
    rows: Row<DataGridFeatures, TData>[] | null;
    map: Map<string, number>;
  } | null>(null);

  const propsRef = useAsRef({
    ...props,
    columns,
    data,
    initialState,
    rowHeight: rowHeightProp,
  });

  // Seeds the store once on mount; later prop changes arrive through the controlled change handlers.
  React.useEffect(() => {
    const { initialState: seed, rowHeight: seedRowHeight } = propsRef.current;
    useDataGridStore.getState().batch({
      columnFilters: seed?.columnFilters ?? [],
      rowHeight: seedRowHeight,
      rowSelection: seed?.rowSelection ?? {},
      sorting: seed?.sorting ?? [],
    });
  }, [propsRef]);

  // Sync declaratively-provided pending cells into the store.
  React.useEffect(() => {
    useDataGridStore.getState().setGeneratingCells(pendingCells ?? new Set<string>());
    return () => useDataGridStore.getState().setGeneratingCells(new Set<string>());
  }, [pendingCells]);

  // Store adapter wrapping Zustand with microtask-batched updates
  // This prevents multiple synchronous state changes from causing multiple re-renders
  const store = React.useMemo(() => {
    const zustandStore = useDataGridStore;
    let pendingUpdates: Partial<DataGridStore> = {};
    let isBatching = false;
    let pendingMicrotask = false;

    const flushUpdates = () => {
      pendingMicrotask = false;
      if (Object.keys(pendingUpdates).length > 0) {
        const updates = pendingUpdates;
        pendingUpdates = {};
        zustandStore.getState().batch(updates);
      }
    };

    const setStateImpl = <K extends keyof DataGridStore>(key: K, value: DataGridStore[K]) => {
      pendingUpdates[key] = value;

      if (isBatching) {
        return;
      }

      // Schedule microtask to batch rapid updates
      if (!pendingMicrotask) {
        pendingMicrotask = true;
        queueMicrotask(flushUpdates);
      }
    };

    return {
      batch: (fn: () => void) => {
        isBatching = true;
        try {
          fn();
        } finally {
          isBatching = false;
          flushUpdates();
        }
      },
      getState: zustandStore.getState,
      setState: setStateImpl,
      subscribe: zustandStore.subscribe,
    };
  }, []);

  // Subscribe to Zustand store state with shallow comparison to minimize re-renders
  const {
    focusedCell,
    editingCell,
    selectionState,
    searchQuery,
    searchMatches,
    matchIndex,
    searchOpen,
    sorting,
    columnFilters,
    rowSelection,
    rowHeight,
    contextMenu,
    pasteDialog,
    generatingCells,
  } = useDataGridStore(
    useShallow((s) => ({
      columnFilters: s.columnFilters,
      contextMenu: s.contextMenu,
      editingCell: s.editingCell,
      focusedCell: s.focusedCell,
      generatingCells: s.generatingCells,
      matchIndex: s.matchIndex,
      pasteDialog: s.pasteDialog,
      rowHeight: s.rowHeight,
      rowSelection: s.rowSelection,
      searchMatches: s.searchMatches,
      searchOpen: s.searchOpen,
      searchQuery: s.searchQuery,
      selectionState: s.selectionState,
      sorting: s.sorting,
    })),
  );

  const rowHeightValue = getRowHeightValue(rowHeight);

  const prevCellSelectionMapRef = React.useRef(new Map<number, Set<string>>());

  // Memoize per-row selection sets to prevent unnecessary row re-renders
  // Each row gets a stable Set reference that only changes when its cells' selection changes
  const { selectedCells } = selectionState;
  const cellSelectionMap = React.useMemo(() => {
    if (selectedCells.size === 0) {
      prevCellSelectionMapRef.current.clear();
      return null;
    }

    const newRowCells = new Map<number, Set<string>>();
    for (const cellKey of selectedCells) {
      const { rowIndex } = parseCellKey(cellKey);
      let rowSet = newRowCells.get(rowIndex);
      if (!rowSet) {
        rowSet = new Set<string>();
        newRowCells.set(rowIndex, rowSet);
      }
      rowSet.add(cellKey);
    }

    const stableMap = new Map<number, Set<string>>();
    for (const [rowIndex, newSet] of newRowCells) {
      const prevSet = prevCellSelectionMapRef.current.get(rowIndex);
      if (prevSet && prevSet.size === newSet.size && [...newSet].every((key) => prevSet.has(key))) {
        stableMap.set(rowIndex, prevSet);
      } else {
        stableMap.set(rowIndex, newSet);
      }
    }

    prevCellSelectionMapRef.current = stableMap;
    return stableMap;
  }, [selectedCells]);

  const hasSelection = selectedCells.size > 0;

  const columnIds = React.useMemo(() => getColumnIds(columns), [columns]);

  const navigableColumnIds = React.useMemo(
    () => columnIds.filter((c) => !NON_NAVIGABLE_COLUMN_IDS.has(c)),
    [columnIds],
  );

  const onDataUpdate = React.useCallback(
    (updates: CellUpdate | CellUpdate[]) => {
      if (propsRef.current.readOnly) {
        return;
      }

      const updateArray = Array.isArray(updates) ? updates : [updates];

      if (updateArray.length === 0) {
        return;
      }

      propsRef.current.onDataChange?.(
        mergeCellUpdates(propsRef.current.data, tableRef.current?.getRowModel().rows, updateArray),
      );
    },
    [propsRef],
  );

  const getIsCellSelected = React.useCallback(
    (rowIndex: number, columnId: string) => {
      const currentSelectionState = store.getState().selectionState;
      return currentSelectionState.selectedCells.has(getCellKey(rowIndex, columnId));
    },
    [store],
  );

  // Pre-compute visual row index map for O(1) lookups (used by select column)
  // Cache is invalidated when row model identity changes (sorting/filtering)
  const getVisualRowIndex = React.useCallback((rowId: string): number | undefined => {
    const rows = tableRef.current?.getRowModel().rows;
    if (!rows) {
      return undefined;
    }

    if (visualRowIndexCacheRef.current?.rows !== rows) {
      const map = new Map<string, number>();
      for (const [i, row] of rows.entries()) {
        map.set(row.id, i + 1);
      }
      visualRowIndexCacheRef.current = { map, rows };
    }

    return visualRowIndexCacheRef.current.map.get(rowId);
  }, []);

  const onSelectionClear = React.useCallback(() => {
    store.batch(() => {
      store.setState("selectionState", {
        isSelecting: false,
        selectedCells: new Set(),
        selectionRange: null,
      });
      store.setState("rowSelection", {});
    });
  }, [store]);

  const selectAll = React.useCallback(() => {
    const allCells = new Set<string>();
    const currentTable = tableRef.current;
    const rows = currentTable?.getRowModel().rows ?? [];
    const rowCount = rows.length ?? propsRef.current.data.length;

    for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
      for (const columnId of columnIds) {
        allCells.add(getCellKey(rowIndex, columnId));
      }
    }

    const [firstColumnId] = columnIds;
    const lastColumnId = columnIds.at(-1);

    store.setState("selectionState", {
      isSelecting: false,
      selectedCells: allCells,
      selectionRange:
        columnIds.length > 0 && rowCount > 0 && firstColumnId && lastColumnId
          ? {
              end: { columnId: lastColumnId, rowIndex: rowCount - 1 },
              start: { columnId: firstColumnId, rowIndex: 0 },
            }
          : null,
    });
  }, [columnIds, propsRef, store]);

  const selectColumn = React.useCallback(
    (columnId: string) => {
      const currentTable = tableRef.current;
      const rows = currentTable?.getRowModel().rows ?? [];
      const rowCount = rows.length ?? propsRef.current.data.length;

      if (rowCount === 0) {
        return;
      }

      const columnCells = new Set<string>();

      for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
        columnCells.add(getCellKey(rowIndex, columnId));
      }

      store.setState("selectionState", {
        isSelecting: false,
        selectedCells: columnCells,
        selectionRange: {
          end: { columnId, rowIndex: rowCount - 1 },
          start: { columnId, rowIndex: 0 },
        },
      });
    },
    [propsRef, store],
  );

  const selectRange = React.useCallback(
    (start: CellPosition, end: CellPosition, isSelecting = false) => {
      const startColIndex = columnIds.indexOf(start.columnId);
      const endColIndex = columnIds.indexOf(end.columnId);

      const minRow = Math.min(start.rowIndex, end.rowIndex);
      const maxRow = Math.max(start.rowIndex, end.rowIndex);
      const minCol = Math.min(startColIndex, endColIndex);
      const maxCol = Math.max(startColIndex, endColIndex);

      const rangeCells = new Set<string>();

      for (let rowIndex = minRow; rowIndex <= maxRow; rowIndex += 1) {
        for (let colIndex = minCol; colIndex <= maxCol; colIndex += 1) {
          const columnId = columnIds[colIndex];
          if (columnId) {
            rangeCells.add(getCellKey(rowIndex, columnId));
          }
        }
      }

      store.setState("selectionState", {
        isSelecting,
        selectedCells: rangeCells,
        selectionRange: { end, start },
      });
    },
    [columnIds, store],
  );

  const onCellsCopy = React.useCallback(async () => {
    const cellKeys = getSelectedCellKeys(store.getState());
    const rows = tableRef.current?.getRowModel().rows;
    if (!cellKeys || !rows) {
      return;
    }

    try {
      await navigator.clipboard.writeText(serializeCellsToTsv(cellKeys, rows));

      if (store.getState().cutCells.size > 0) {
        store.setState("cutCells", new Set());
      }

      toast.success(`${countCells(cellKeys.length)} copied`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to copy to clipboard");
    }
  }, [store]);

  const onCellsCut = React.useCallback(async () => {
    if (propsRef.current.readOnly) {
      return;
    }

    const cellKeys = getSelectedCellKeys(store.getState());
    const rows = tableRef.current?.getRowModel().rows;
    if (!cellKeys || !rows) {
      return;
    }

    try {
      await navigator.clipboard.writeText(serializeCellsToTsv(cellKeys, rows));

      store.setState("cutCells", new Set(cellKeys));

      toast.success(`${countCells(cellKeys.length)} cut`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to cut to clipboard");
    }
  }, [store, propsRef]);

  const restoreFocus = React.useCallback((element: HTMLDivElement | null) => {
    if (element && document.activeElement !== element) {
      requestAnimationFrame(() => {
        element.focus();
      });
    }
  }, []);

  // Row additions land asynchronously; poll until the row model catches up.
  const addRows = React.useCallback(
    async (count: number, expectedRowCount: number) => {
      if (propsRef.current.onRowsAdd) {
        await propsRef.current.onRowsAdd(count);
      } else if (propsRef.current.onRowAdd) {
        for (let i = 0; i < count; i += 1) {
          await propsRef.current.onRowAdd();
        }
      }

      for (let attempt = 0; attempt < ROW_SYNC_ATTEMPTS; attempt += 1) {
        if ((tableRef.current?.getRowModel().rows.length ?? 0) >= expectedRowCount) {
          return;
        }
        await sleep(ROW_SYNC_INTERVAL_MS);
      }
    },
    [propsRef],
  );

  const commitPastedCells = React.useCallback(
    async (
      { cellsSkipped, endColIndex, endRowIndex, updates }: PasteResult,
      start: CellPosition,
      cutCells: Set<string>,
      tableColumns: Column<DataGridFeatures, TData, unknown>[],
    ) => {
      if (updates.length === 0) {
        if (cellsSkipped > 0) {
          toast.error(`${countCells(cellsSkipped)} skipped pasting for invalid data`);
        }
        return;
      }

      if (propsRef.current.onPaste) {
        await propsRef.current.onPaste(updates);
      }

      const allUpdates = [...updates];

      if (cutCells.size > 0) {
        allUpdates.push(...getClearUpdates(cutCells, tableColumns));
        store.setState("cutCells", new Set());
      }

      onDataUpdate(allUpdates);

      toast.success(
        cellsSkipped > 0
          ? `${countCells(updates.length)} pasted, ${cellsSkipped} skipped`
          : `${countCells(updates.length)} pasted`,
      );

      const endColumnId = navigableColumnIds[endColIndex];
      if (endColumnId) {
        selectRange(
          { columnId: start.columnId, rowIndex: start.rowIndex },
          { columnId: endColumnId, rowIndex: endRowIndex },
        );
      }

      restoreFocus(dataGridRef.current);
    },
    [store, navigableColumnIds, propsRef, onDataUpdate, selectRange, restoreFocus],
  );

  const onCellsPaste = React.useCallback(
    async (expandRows = false) => {
      if (propsRef.current.readOnly) {
        return;
      }

      const currentState = store.getState();
      if (!currentState.focusedCell) {
        return;
      }

      const currentTable = tableRef.current;
      if (!currentTable) {
        return;
      }
      const { rows } = currentTable.getRowModel();

      try {
        let { clipboardText } = currentState.pasteDialog;

        if (!clipboardText) {
          clipboardText = await navigator.clipboard.readText();
          if (!clipboardText) {
            return;
          }
        }

        const pastedRows = clipboardText.split("\n").filter((row) => row.length > 0);
        const pastedData = pastedRows.map((row) => row.split("\t"));

        const startRowIndex = currentState.focusedCell.rowIndex;
        const startColIndex = navigableColumnIds.indexOf(currentState.focusedCell.columnId);

        if (startColIndex === -1) {
          return;
        }

        const rowCount = rows.length;
        const rowsNeeded = startRowIndex + pastedData.length - rowCount;

        if (
          rowsNeeded > 0 &&
          !expandRows &&
          propsRef.current.onRowAdd &&
          !currentState.pasteDialog.clipboardText
        ) {
          store.setState("pasteDialog", {
            clipboardText,
            open: true,
            rowsNeeded,
          });
          return;
        }

        if (expandRows && rowsNeeded > 0) {
          await addRows(rowsNeeded, rowCount + rowsNeeded);
        }

        const tableColumns = currentTable.getAllColumns();
        const { cellsSkipped, endColIndex, endRowIndex, updates } = buildPasteUpdates({
          columnMap: new Map(tableColumns.map((c) => [c.id, c])),
          navigableColumnIds,
          pastedData,
          rowCount: currentTable.getRowModel().rows.length,
          startColIndex,
          startRowIndex,
        });

        await commitPastedCells(
          { cellsSkipped, endColIndex, endRowIndex, updates },
          currentState.focusedCell,
          currentState.cutCells,
          tableColumns,
        );

        if (currentState.pasteDialog.open) {
          store.setState("pasteDialog", {
            clipboardText: "",
            open: false,
            rowsNeeded: 0,
          });
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to paste. Please try again.");
      }
    },
    [store, navigableColumnIds, propsRef, addRows, commitPastedCells],
  );

  // Release focus guard after delay to allow async data re-renders to settle.
  // 300ms accounts for db sync and virtualized cell mounting.
  const releaseFocusGuard = React.useCallback((immediate = false) => {
    if (immediate) {
      focusGuardRef.current = false;
      return;
    }

    setTimeout(() => {
      focusGuardRef.current = false;
    }, 300);
  }, []);

  const focusCellWrapper = React.useCallback(
    (rowIndex: number, columnId: string) => {
      focusGuardRef.current = true;

      requestAnimationFrame(() => {
        const cellKey = getCellKey(rowIndex, columnId);
        const cellWrapperElement = cellMapRef.current.get(cellKey);

        if (!cellWrapperElement) {
          const container = dataGridRef.current;
          if (container) {
            container.focus();
          }
          releaseFocusGuard();
          return;
        }

        cellWrapperElement.focus();
        releaseFocusGuard();
      });
    },
    [releaseFocusGuard],
  );

  const focusCell = React.useCallback(
    (rowIndex: number, columnId: string) => {
      store.batch(() => {
        store.setState("focusedCell", { columnId, rowIndex });
        store.setState("editingCell", null);
      });

      const currentState = store.getState();

      if (currentState.searchOpen) {
        return;
      }

      focusCellWrapper(rowIndex, columnId);
    },
    [store, focusCellWrapper],
  );

  const onRowsDelete = React.useCallback(
    async (rowIndices: number[]) => {
      if (propsRef.current.readOnly || !propsRef.current.onRowsDelete || rowIndices.length === 0) {
        return;
      }

      const currentTable = tableRef.current;
      const rows = currentTable?.getRowModel().rows;

      if (!rows || rows.length === 0) {
        return;
      }

      const currentState = store.getState();
      const currentFocusedColumn = currentState.focusedCell?.columnId ?? navigableColumnIds[0];

      const minDeletedRowIndex = Math.min(...rowIndices);

      const rowsToDelete: TData[] = [];
      for (const rowIndex of rowIndices) {
        const row = rows[rowIndex];
        if (row) {
          rowsToDelete.push(row.original);
        }
      }

      await propsRef.current.onRowsDelete(rowsToDelete, rowIndices);

      store.batch(() => {
        store.setState("selectionState", {
          isSelecting: false,
          selectedCells: new Set(),
          selectionRange: null,
        });
        store.setState("rowSelection", {});
        store.setState("editingCell", null);
      });

      requestAnimationFrame(() => {
        const newRowCount = tableRef.current?.getRowModel().rows.length ?? 0;

        if (newRowCount > 0 && currentFocusedColumn) {
          const targetRowIndex = Math.min(minDeletedRowIndex, newRowCount - 1);
          focusCell(targetRowIndex, currentFocusedColumn);
        }
      });
    },
    [propsRef, store, navigableColumnIds, focusCell],
  );

  const navigateCell = React.useCallback(
    (direction: NavigationDirection) => {
      const currentState = store.getState();
      if (!currentState.focusedCell) {
        return;
      }

      const { rowIndex, columnId } = currentState.focusedCell;
      const rowVirtualizer = rowVirtualizerRef.current;
      const isRtl = dir === "rtl";

      const target = getNavigationTarget({
        columnId,
        columnIds: navigableColumnIds,
        direction,
        isRtl,
        pageSize: rowVirtualizer?.getVirtualItems().length ?? DEFAULT_PAGE_SIZE,
        rowCount: tableRef.current?.getRowModel().rows.length ?? 0,
        rowIndex,
      });
      const rowChanged = target.rowIndex !== rowIndex;
      const columnChanged = target.columnId !== columnId;

      if (!rowChanged && !columnChanged) {
        return;
      }

      focusCell(target.rowIndex, target.columnId);

      // Scrolls are applied synchronously to avoid flashing.
      const container = dataGridRef.current;
      if (!container) {
        return;
      }

      const scrollTargetCellIntoView = (targetCell: HTMLDivElement) => {
        scrollCellIntoView({
          container,
          direction: getScrollDirection(direction),
          isRtl,
          tableRef,
          targetCell,
          viewportOffset: VIEWPORT_OFFSET,
        });
      };

      const targetCellKey = getCellKey(target.rowIndex, target.columnId);
      const targetRow = rowMapRef.current.get(target.rowIndex);

      // An unrendered row is scrolled in first; its cells only exist once it has mounted.
      if (!targetRow) {
        if (rowVirtualizer) {
          rowVirtualizer.scrollToIndex(target.rowIndex, { align: getScrollAlign(direction) });
          if (columnChanged) {
            requestAnimationFrame(() => {
              const targetCell = cellMapRef.current.get(targetCellKey);
              if (targetCell) {
                scrollTargetCellIntoView(targetCell);
              }
            });
          }
        } else {
          container.scrollTop = target.rowIndex * rowHeightValue;
        }
        return;
      }

      if (rowChanged && VERTICAL_DIRECTIONS.has(direction)) {
        requestAnimationFrame(() => {
          scrollRowIntoView(
            container,
            targetRow,
            getViewportBounds(container, headerRef.current, footerRef.current),
            direction,
          );
        });
      }

      const targetCell = cellMapRef.current.get(targetCellKey);
      if (columnChanged && targetCell) {
        requestAnimationFrame(() => {
          scrollTargetCellIntoView(targetCell);
        });
      }
    },
    [dir, store, navigableColumnIds, focusCell, rowHeightValue],
  );

  const onCellEditingStart = React.useCallback(
    (rowIndex: number, columnId: string) => {
      if (propsRef.current.readOnly) {
        return;
      }

      store.batch(() => {
        store.setState("focusedCell", { columnId, rowIndex });
        store.setState("editingCell", { columnId, rowIndex });
      });
    },
    [store, propsRef],
  );

  const onCellEditingStop = React.useCallback(
    (opts?: { moveToNextRow?: boolean; direction?: NavigationDirection }) => {
      const currentState = store.getState();
      const currentEditing = currentState.editingCell;

      store.setState("editingCell", null);

      if (opts?.moveToNextRow && currentEditing) {
        const { rowIndex, columnId } = currentEditing;
        const currentTable = tableRef.current;
        const rows = currentTable?.getRowModel().rows ?? [];
        const rowCount = rows.length ?? propsRef.current.data.length;

        const nextRowIndex = rowIndex + 1;
        if (nextRowIndex < rowCount) {
          requestAnimationFrame(() => {
            focusCell(nextRowIndex, columnId);
          });
        }
      } else if (opts?.direction && currentEditing) {
        const { rowIndex, columnId } = currentEditing;
        focusCell(rowIndex, columnId);
        requestAnimationFrame(() => {
          navigateCell(opts.direction ?? "right");
        });
      } else if (currentEditing) {
        const { rowIndex, columnId } = currentEditing;
        focusCellWrapper(rowIndex, columnId);
      }
    },
    [store, propsRef, focusCell, navigateCell, focusCellWrapper],
  );

  const onSearchOpenChange = React.useCallback(
    (open: boolean) => {
      if (open) {
        store.setState("searchOpen", true);
        return;
      }

      const currentState = store.getState();
      const currentMatch =
        currentState.matchIndex >= 0 && currentState.searchMatches[currentState.matchIndex];

      store.batch(() => {
        store.setState("searchOpen", false);
        store.setState("searchQuery", "");
        store.setState("searchMatches", []);
        store.setState("matchIndex", -1);

        if (currentMatch) {
          store.setState("focusedCell", {
            columnId: currentMatch.columnId,
            rowIndex: currentMatch.rowIndex,
          });
        }
      });

      if (dataGridRef.current && document.activeElement !== dataGridRef.current) {
        dataGridRef.current.focus();
      }
    },
    [store],
  );

  const onSearch = React.useCallback(
    (query: string) => {
      if (!query.trim()) {
        store.batch(() => {
          store.setState("searchMatches", []);
          store.setState("matchIndex", -1);
        });
        return;
      }

      const matches: CellPosition[] = [];
      const currentTable = tableRef.current;
      const rows = currentTable?.getRowModel().rows ?? [];

      const lowerQuery = query.toLowerCase();

      for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
        const row = rows[rowIndex];
        if (!row) {
          continue;
        }

        for (const columnId of columnIds) {
          const cell = row.getVisibleCells().find((c) => c.column.id === columnId);
          if (!cell) {
            continue;
          }

          const value = cell.getValue();
          const stringValue = String(value ?? "").toLowerCase();

          if (stringValue.includes(lowerQuery)) {
            matches.push({ columnId, rowIndex });
          }
        }
      }

      store.batch(() => {
        store.setState("searchMatches", matches);
        store.setState("matchIndex", matches.length > 0 ? 0 : -1);
      });

      const [firstMatch] = matches;
      if (firstMatch) {
        rowVirtualizerRef.current?.scrollToIndex(firstMatch.rowIndex, {
          align: "center",
        });
      }
    },
    [columnIds, store],
  );

  const onSearchQueryChange = React.useCallback(
    (query: string) => store.setState("searchQuery", query),
    [store],
  );

  const onNavigateToPrevMatch = React.useCallback(() => {
    const currentState = store.getState();
    if (currentState.searchMatches.length === 0) {
      return;
    }

    const prevIndex =
      currentState.matchIndex - 1 < 0
        ? currentState.searchMatches.length - 1
        : currentState.matchIndex - 1;
    const match = currentState.searchMatches[prevIndex];

    if (match) {
      rowVirtualizerRef.current?.scrollToIndex(match.rowIndex, {
        align: "center",
      });

      requestAnimationFrame(() => {
        store.setState("matchIndex", prevIndex);
        requestAnimationFrame(() => {
          focusCell(match.rowIndex, match.columnId);
        });
      });
    }
  }, [store, focusCell]);

  const onNavigateToNextMatch = React.useCallback(() => {
    const currentState = store.getState();
    if (currentState.searchMatches.length === 0) {
      return;
    }

    const nextIndex = (currentState.matchIndex + 1) % currentState.searchMatches.length;
    const match = currentState.searchMatches[nextIndex];

    if (match) {
      rowVirtualizerRef.current?.scrollToIndex(match.rowIndex, {
        align: "center",
      });

      requestAnimationFrame(() => {
        store.setState("matchIndex", nextIndex);
        requestAnimationFrame(() => {
          focusCell(match.rowIndex, match.columnId);
        });
      });
    }
  }, [store, focusCell]);

  const getIsSearchMatch = React.useCallback(
    (rowIndex: number, columnId: string) => {
      const currentSearchMatches = store.getState().searchMatches;
      return currentSearchMatches.some(
        (match) => match.rowIndex === rowIndex && match.columnId === columnId,
      );
    },
    [store],
  );

  const getIsActiveSearchMatch = React.useCallback(
    (rowIndex: number, columnId: string) => {
      const currentState = store.getState();
      if (currentState.matchIndex < 0) {
        return false;
      }
      const currentMatch = currentState.searchMatches[currentState.matchIndex];
      return currentMatch?.rowIndex === rowIndex && currentMatch?.columnId === columnId;
    },
    [store],
  );

  // Compute search match data for targeted row re-renders
  // Maps rowIndex -> Set of columnIds that have matches in that row
  const searchMatchesByRow = React.useMemo(() => {
    if (searchMatches.length === 0) {
      return null;
    }
    const rowMap = new Map<number, Set<string>>();
    for (const match of searchMatches) {
      let columnSet = rowMap.get(match.rowIndex);
      if (!columnSet) {
        columnSet = new Set<string>();
        rowMap.set(match.rowIndex, columnSet);
      }
      columnSet.add(match.columnId);
    }
    return rowMap;
  }, [searchMatches]);

  const activeSearchMatch = React.useMemo<CellPosition | null>(() => {
    if (matchIndex < 0 || searchMatches.length === 0) {
      return null;
    }
    return searchMatches[matchIndex] ?? null;
  }, [searchMatches, matchIndex]);

  const blurCell = React.useCallback(() => {
    const currentState = store.getState();
    if (currentState.editingCell && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    store.batch(() => {
      store.setState("focusedCell", null);
      store.setState("editingCell", null);
    });
  }, [store]);

  const onCellClick = React.useCallback(
    (rowIndex: number, columnId: string, event?: React.MouseEvent) => {
      if (event?.button === 2) {
        return;
      }

      const currentState = store.getState();
      const currentFocused = currentState.focusedCell;

      const scrollToCell = () => {
        requestAnimationFrame(() => {
          const container = dataGridRef.current;
          const cellKey = getCellKey(rowIndex, columnId);
          const targetCell = cellMapRef.current.get(cellKey);

          if (container && targetCell) {
            scrollCellIntoView({
              container,
              isRtl: dir === "rtl",
              tableRef,
              targetCell,
              viewportOffset: VIEWPORT_OFFSET,
            });
          }
        });
      };

      if (event) {
        if (event.ctrlKey || event.metaKey) {
          event.preventDefault();
          const cellKey = getCellKey(rowIndex, columnId);
          const newSelectedCells = new Set(currentState.selectionState.selectedCells);

          if (newSelectedCells.has(cellKey)) {
            newSelectedCells.delete(cellKey);
          } else {
            newSelectedCells.add(cellKey);
          }

          store.setState("selectionState", {
            isSelecting: false,
            selectedCells: newSelectedCells,
            selectionRange: null,
          });
          focusCell(rowIndex, columnId);
          scrollToCell();
          return;
        }

        if (event.shiftKey && currentState.focusedCell) {
          event.preventDefault();
          selectRange(currentState.focusedCell, { columnId, rowIndex });
          scrollToCell();
          return;
        }
      }

      const hasSelectedCells = currentState.selectionState.selectedCells.size > 0;
      const hasSelectedRows = Object.keys(currentState.rowSelection).length > 0;

      if (hasSelectedCells && !currentState.selectionState.isSelecting) {
        const cellKey = getCellKey(rowIndex, columnId);
        const isClickingSelectedCell = currentState.selectionState.selectedCells.has(cellKey);

        if (isClickingSelectedCell) {
          focusCell(rowIndex, columnId);
          scrollToCell();
          return;
        }
        onSelectionClear();
      } else if (hasSelectedRows && columnId !== "select") {
        onSelectionClear();
      }

      if (currentFocused?.rowIndex === rowIndex && currentFocused?.columnId === columnId) {
        onCellEditingStart(rowIndex, columnId);
      } else {
        focusCell(rowIndex, columnId);
        scrollToCell();
      }
    },
    [store, focusCell, onCellEditingStart, selectRange, onSelectionClear, dir],
  );

  const onCellDoubleClick = React.useCallback(
    (rowIndex: number, columnId: string, event?: React.MouseEvent) => {
      if (event?.defaultPrevented) {
        return;
      }

      onCellEditingStart(rowIndex, columnId);
    },
    [onCellEditingStart],
  );

  const onCellMouseDown = React.useCallback(
    (rowIndex: number, columnId: string, event: React.MouseEvent) => {
      if (event.button === 2) {
        return;
      }

      event.preventDefault();

      if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const cellKey = getCellKey(rowIndex, columnId);
        store.batch(() => {
          store.setState("selectionState", {
            isSelecting: true,
            selectedCells: propsRef.current.enableSingleCellSelection
              ? new Set([cellKey])
              : new Set(),
            selectionRange: {
              end: { columnId, rowIndex },
              start: { columnId, rowIndex },
            },
          });
          store.setState("editingCell", null);
          store.setState("rowSelection", {});
        });
      }
    },
    [store, propsRef],
  );

  const onCellMouseEnter = React.useCallback(
    (rowIndex: number, columnId: string) => {
      const currentState = store.getState();
      if (currentState.selectionState.isSelecting && currentState.selectionState.selectionRange) {
        const { start } = currentState.selectionState.selectionRange;
        const end = { columnId, rowIndex };

        if (
          currentState.focusedCell?.rowIndex !== start.rowIndex ||
          currentState.focusedCell?.columnId !== start.columnId
        ) {
          focusCell(start.rowIndex, start.columnId);
        }

        selectRange(start, end, true);
      }
    },
    [store, selectRange, focusCell],
  );

  const onCellMouseUp = React.useCallback(() => {
    const currentState = store.getState();
    store.setState("selectionState", {
      ...currentState.selectionState,
      isSelecting: false,
    });
  }, [store]);

  const onCellContextMenu = React.useCallback(
    (rowIndex: number, columnId: string, event: React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const currentState = store.getState();
      const cellKey = getCellKey(rowIndex, columnId);
      const isTargetCellSelected = currentState.selectionState.selectedCells.has(cellKey);

      if (!isTargetCellSelected) {
        store.batch(() => {
          store.setState("selectionState", {
            isSelecting: false,
            selectedCells: new Set([cellKey]),
            selectionRange: {
              end: { columnId, rowIndex },
              start: { columnId, rowIndex },
            },
          });
          store.setState("focusedCell", { columnId, rowIndex });
        });
      }

      store.setState("contextMenu", {
        open: true,
        x: event.clientX,
        y: event.clientY,
      });
    },
    [store],
  );

  const onContextMenuOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        const currentMenu = store.getState().contextMenu;
        store.setState("contextMenu", {
          open: false,
          x: currentMenu.x,
          y: currentMenu.y,
        });
      }
    },
    [store],
  );

  const onSortingChange = React.useCallback(
    (updater: Updater<SortingState>) => {
      const newSorting = functionalUpdate(updater, store.getState().sorting);
      store.setState("sorting", newSorting);

      propsRef.current.onSortingChange?.(newSorting);
    },
    [store, propsRef],
  );

  const onColumnFiltersChange = React.useCallback(
    (updater: Updater<ColumnFiltersState>) => {
      const newColumnFilters = functionalUpdate(updater, store.getState().columnFilters);
      store.setState("columnFilters", newColumnFilters);

      propsRef.current.onColumnFiltersChange?.(newColumnFilters);
    },
    [store, propsRef],
  );

  const onRowSelectionChange = React.useCallback(
    (updater: Updater<RowSelectionState>) => {
      const newRowSelection = functionalUpdate(updater, store.getState().rowSelection);

      const selectedRows = Object.keys(newRowSelection).filter((key) => newRowSelection[key]);

      const selectedRowCells = new Set<string>();
      const rows = tableRef.current?.getRowModel().rows ?? [];

      for (const rowId of selectedRows) {
        const rowIndex = rows.findIndex((r) => r.id === rowId);
        if (rowIndex === -1) {
          continue;
        }

        for (const columnId of columnIds) {
          selectedRowCells.add(getCellKey(rowIndex, columnId));
        }
      }

      store.batch(() => {
        store.setState("rowSelection", newRowSelection);
        store.setState("selectionState", {
          isSelecting: false,
          selectedCells: selectedRowCells,
          selectionRange: null,
        });
        store.setState("focusedCell", null);
        store.setState("editingCell", null);
      });
    },
    [store, columnIds],
  );

  const onRowSelect = React.useCallback(
    (rowIndex: number, selected: boolean, shiftKey: boolean) => {
      const currentState = store.getState();
      const rows = tableRef.current?.getRowModel().rows ?? [];
      const currentRow = rows[rowIndex];
      if (!currentRow) {
        return;
      }

      const { lastClickedRowIndex } = currentState;
      const rowIds =
        shiftKey && lastClickedRowIndex !== null
          ? rows
              .slice(
                Math.min(lastClickedRowIndex, rowIndex),
                Math.max(lastClickedRowIndex, rowIndex) + 1,
              )
              .map((row) => row.id)
          : [currentRow.id];

      onRowSelectionChange(setRowsSelected(currentState.rowSelection, rowIds, selected));

      store.setState("lastClickedRowIndex", rowIndex);
    },
    [store, onRowSelectionChange],
  );

  const onRowHeightChange = React.useCallback(
    (updater: Updater<RowHeightValue>) => {
      const newRowHeight = functionalUpdate(updater, store.getState().rowHeight);
      store.setState("rowHeight", newRowHeight);
      propsRef.current.onRowHeightChange?.(newRowHeight);
    },
    [store, propsRef],
  );

  const onColumnClick = React.useCallback(
    (columnId: string) => {
      if (!propsRef.current.enableColumnSelection) {
        onSelectionClear();
        return;
      }

      selectColumn(columnId);
    },
    [propsRef, selectColumn, onSelectionClear],
  );

  const onPasteDialogOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        store.setState("pasteDialog", {
          clipboardText: "",
          open: false,
          rowsNeeded: 0,
        });
      }
    },
    [store],
  );

  const defaultColumn: Partial<ColumnDef<DataGridFeatures, TData>> = React.useMemo(
    () => ({
      // Note: cell is rendered directly in DataGridRow to bypass flexRender's
      // unstable cell.getContext() (see TanStack Table issue #4794)
      maxSize: MAX_COLUMN_SIZE,
      minSize: MIN_COLUMN_SIZE,
    }),
    [],
  );

  const tableMeta = React.useMemo<TableMeta<DataGridFeatures, TData>>(
    () => ({
      ...propsRef.current.meta,
      cellMapRef,
      // Getters read the frequently changing state lazily so meta stays stable.
      get contextMenu() {
        return store.getState().contextMenu;
      },
      dataGridRef,
      get editingCell() {
        return store.getState().editingCell;
      },
      get focusedCell() {
        return store.getState().focusedCell;
      },
      getIsActiveSearchMatch,
      getIsCellSelected,
      getIsSearchMatch,
      getVisualRowIndex,
      onCellClick,
      onCellContextMenu,
      onCellDoubleClick,
      onCellEditingStart,
      onCellEditingStop,
      onCellMouseDown,
      onCellMouseEnter,
      onCellMouseUp,
      onCellsCopy,
      onCellsCut,
      onCellsPaste,
      onColumnClick,
      onColumnDelete: propsRef.current.onColumnDelete,
      onColumnUpdate: propsRef.current.onColumnUpdate,
      onContextMenuOpenChange,
      onDataUpdate,
      onFilesDelete: propsRef.current.onFilesDelete || undefined,
      onFilesUpload: propsRef.current.onFilesUpload || undefined,
      onPasteDialogOpenChange,
      onRowHeightChange,
      onRowSelect,
      onRowsDelete: propsRef.current.onRowsDelete ? onRowsDelete : undefined,
      onSelectionClear,
      get pasteDialog() {
        return store.getState().pasteDialog;
      },
      get readOnly() {
        return propsRef.current.readOnly;
      },
      get rowHeight() {
        return store.getState().rowHeight;
      },
      get searchOpen() {
        return store.getState().searchOpen;
      },
      get selectionState() {
        return store.getState().selectionState;
      },
    }),
    [
      propsRef,
      store,
      getIsCellSelected,
      getVisualRowIndex,
      getIsSearchMatch,
      getIsActiveSearchMatch,
      onRowHeightChange,
      onRowSelect,
      onDataUpdate,
      onRowsDelete,
      onColumnClick,
      onCellClick,
      onCellDoubleClick,
      onCellMouseDown,
      onCellMouseEnter,
      onCellMouseUp,
      onCellContextMenu,
      onCellEditingStart,
      onCellEditingStop,
      onCellsCopy,
      onCellsCut,
      onCellsPaste,
      onSelectionClear,
      onContextMenuOpenChange,
      onPasteDialogOpenChange,
    ],
  );

  // Memoize state object to reduce shallow equality checks
  const tableState = React.useMemo<Partial<TableState<DataGridFeatures>>>(
    () => ({
      ...propsRef.current.state,
      columnFilters,
      rowSelection,
      sorting,
    }),
    [propsRef, sorting, columnFilters, rowSelection],
  );

  const tableOptions = React.useMemo<TableOptions<DataGridFeatures, TData>>(
    () => ({
      ...propsRef.current,
      columnResizeDirection: dir,
      columnResizeMode: "onChange",
      columns,
      data,
      defaultColumn,
      features: dataGridFeatures,
      initialState: propsRef.current.initialState,
      meta: tableMeta,
      onColumnFiltersChange,
      onRowSelectionChange,
      onSortingChange,
      state: tableState,
    }),
    [
      propsRef,
      data,
      columns,
      defaultColumn,
      tableState,
      dir,
      onRowSelectionChange,
      onSortingChange,
      onColumnFiltersChange,
      tableMeta,
    ],
  );

  const table = useTable(tableOptions);

  useIsomorphicLayoutEffect(() => {
    tableRef.current = table;
  }, [table]);

  // The table instance is stable and its sizing state lives behind it, so a memo keyed on
  // the instance would never refresh; the loop is a few dozen headers, cheaper than a memo.
  const columnSizeVars = getColumnSizeVars(table);

  const { columnPinning } = table.state;
  const adjustLayout =
    isFirefox && ((columnPinning.start?.length ?? 0) > 0 || (columnPinning.end?.length ?? 0) > 0);

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual has no React Compiler safe API; remove once @tanstack/react-virtual ships one.
  const rowVirtualizer = useVirtualizer({
    count: table.getRowModel().rows.length,
    estimateSize: () => rowHeightValue,
    getScrollElement: () => dataGridRef.current,
    measureElement: isFirefox ? undefined : (element) => element?.getBoundingClientRect().height,
    overscan,
  });

  useIsomorphicLayoutEffect(() => {
    rowVirtualizerRef.current = rowVirtualizer;
  }, [rowVirtualizer]);

  const onScrollToRow = React.useCallback(
    async (opts: Partial<CellPosition>) => {
      const rowIndex = opts?.rowIndex ?? 0;
      const columnId = opts?.columnId;

      focusGuardRef.current = true;

      const targetColumnId =
        columnId ??
        getColumnIds(propsRef.current.columns).find((c) => !NON_NAVIGABLE_COLUMN_IDS.has(c));

      if (!targetColumnId) {
        releaseFocusGuard(true);
        return;
      }

      const onScrollAndFocus = async (retryCount: number): Promise<void> => {
        const currentRowCount = propsRef.current.data.length;

        // The requested row may not exist yet; wait for the data to update.
        if (rowIndex >= currentRowCount && retryCount > 0) {
          await sleep(SCROLL_SYNC_RETRY_MS);
          await onScrollAndFocus(retryCount - 1);
          return;
        }

        const safeRowIndex = Math.min(rowIndex, Math.max(0, currentRowCount - 1));

        const isBottomHalf = safeRowIndex > currentRowCount / 2;
        rowVirtualizer.scrollToIndex(safeRowIndex, {
          align: isBottomHalf ? "end" : "start",
        });

        await nextFrame();

        const container = dataGridRef.current;
        const targetRow = rowMapRef.current.get(safeRowIndex);

        if (container && targetRow) {
          scrollRowIntoView(
            container,
            targetRow,
            getViewportBounds(container, headerRef.current, footerRef.current),
          );
        }

        store.batch(() => {
          store.setState("focusedCell", {
            columnId: targetColumnId,
            rowIndex: safeRowIndex,
          });
          store.setState("editingCell", null);
        });

        const cellKey = getCellKey(safeRowIndex, targetColumnId);
        const cellElement = cellMapRef.current.get(cellKey);

        if (cellElement) {
          cellElement.focus();
          releaseFocusGuard();
        } else if (retryCount > 0) {
          await nextFrame();
          await onScrollAndFocus(retryCount - 1);
        } else {
          dataGridRef.current?.focus();
          releaseFocusGuard();
        }
      };

      await onScrollAndFocus(SCROLL_SYNC_RETRY_COUNT);
    },
    [rowVirtualizer, propsRef, store, releaseFocusGuard],
  );

  const onRowAdd = React.useCallback(
    async (event?: React.MouseEvent<HTMLDivElement>) => {
      if (propsRef.current.readOnly || !propsRef.current.onRowAdd) {
        return;
      }

      const initialRowCount = propsRef.current.data.length;

      let result: Partial<CellPosition> | null;
      try {
        result = await propsRef.current.onRowAdd(event);
      } catch {
        // Callback threw an error, don't proceed with scroll/focus
        return;
      }

      if (result === null || event?.defaultPrevented) {
        return;
      }

      onSelectionClear();

      // Trust the returned rowIndex from the callback
      // onScrollToRow will handle retries if the row isn't rendered yet
      const targetRowIndex = result.rowIndex ?? initialRowCount;
      const targetColumnId = result.columnId;

      onScrollToRow({
        columnId: targetColumnId,
        rowIndex: targetRowIndex,
      });
    },
    [propsRef, onScrollToRow, onSelectionClear],
  );

  const onCellsClear = React.useCallback(() => {
    const currentState = store.getState();
    const cellKeys = getSelectedCellKeys(currentState);
    if (!cellKeys) {
      return;
    }

    onDataUpdate(getClearUpdates(cellKeys, tableRef.current?.getAllColumns() ?? []));

    if (currentState.selectionState.selectedCells.size > 0) {
      onSelectionClear();
    }

    if (currentState.cutCells.size > 0) {
      store.setState("cutCells", new Set());
    }
  }, [store, onDataUpdate, onSelectionClear]);

  const onRowAddShortcut = React.useCallback(
    async (fallbackColumnId: string) => {
      const { onRowAdd: addRow } = propsRef.current;
      if (!addRow) {
        return;
      }

      const initialRowCount = propsRef.current.data.length;

      let result: Partial<CellPosition> | null;
      try {
        result = await addRow();
      } catch {
        return;
      }

      if (result === null) {
        return;
      }

      onSelectionClear();

      onScrollToRow({
        columnId: result.columnId ?? fallbackColumnId,
        rowIndex: result.rowIndex ?? initialRowCount,
      });
    },
    [propsRef, onSelectionClear, onScrollToRow],
  );

  // Ctrl+Shift+Arrow grows the selection to the grid's edge in that direction.
  const extendSelectionToEdge = React.useCallback(
    (key: ArrowKey) => {
      const currentState = store.getState();
      if (!currentState.focusedCell) {
        return;
      }

      const selectionEdge =
        currentState.selectionState.selectionRange?.end || currentState.focusedCell;
      const selectionStart =
        currentState.selectionState.selectionRange?.start || currentState.focusedCell;
      const container = dataGridRef.current;
      const isRtl = dir === "rtl";

      if (key === "ArrowUp" || key === "ArrowDown") {
        const rowCount =
          tableRef.current?.getRowModel().rows.length || propsRef.current.data.length;
        const rowIndex = key === "ArrowUp" ? 0 : Math.max(0, rowCount - 1);

        selectRange(selectionStart, { columnId: selectionEdge.columnId, rowIndex });
        rowVirtualizerRef.current?.scrollToIndex(rowIndex, {
          align: key === "ArrowUp" ? "start" : "end",
        });
        restoreFocus(container);
        return;
      }

      const toStart = (key === "ArrowLeft") !== isRtl;
      const targetColumnId = toStart ? navigableColumnIds[0] : navigableColumnIds.at(-1);
      if (!targetColumnId) {
        return;
      }

      selectRange(selectionStart, { columnId: targetColumnId, rowIndex: selectionEdge.rowIndex });

      const targetCell = cellMapRef.current.get(getCellKey(selectionEdge.rowIndex, targetColumnId));
      if (container && targetCell) {
        scrollCellIntoView({
          container,
          direction: key === "ArrowLeft" ? "home" : "end",
          isRtl,
          tableRef,
          targetCell,
          viewportOffset: VIEWPORT_OFFSET,
        });
      }

      restoreFocus(container);
    },
    [dir, store, propsRef, navigableColumnIds, selectRange, restoreFocus],
  );

  const scrollSelectionEdgeIntoView = React.useCallback(
    (direction: NavigationDirection, from: CellPosition, target: CellPosition) => {
      const container = dataGridRef.current;

      if (target.rowIndex !== from.rowIndex && (direction === "up" || direction === "down")) {
        const targetRow = rowMapRef.current.get(target.rowIndex);
        if (container && targetRow) {
          const scrolled = scrollRowIntoView(
            container,
            targetRow,
            getViewportBounds(container, headerRef.current, footerRef.current),
            direction,
          );
          if (scrolled) {
            restoreFocus(container);
          }
        } else if (rowVirtualizerRef.current) {
          rowVirtualizerRef.current.scrollToIndex(target.rowIndex, {
            align: getScrollAlign(direction),
          });
          restoreFocus(container);
        }
      }

      if (
        target.columnId !== from.columnId &&
        (direction === "left" ||
          direction === "right" ||
          direction === "home" ||
          direction === "end")
      ) {
        const targetCell = cellMapRef.current.get(getCellKey(target.rowIndex, target.columnId));
        if (container && targetCell) {
          scrollCellIntoView({
            container,
            direction,
            isRtl: dir === "rtl",
            tableRef,
            targetCell,
            viewportOffset: VIEWPORT_OFFSET,
          });
        }
      }
    },
    [dir, restoreFocus],
  );

  const extendSelection = React.useCallback(
    (direction: NavigationDirection) => {
      const currentState = store.getState();
      if (!currentState.focusedCell) {
        return;
      }

      const selectionEdge =
        currentState.selectionState.selectionRange?.end || currentState.focusedCell;
      const selectionStart =
        currentState.selectionState.selectionRange?.start || currentState.focusedCell;

      const target = SHIFT_EXTENDABLE_DIRECTIONS.has(direction)
        ? getNavigationTarget({
            columnId: selectionEdge.columnId,
            columnIds: navigableColumnIds,
            direction,
            isRtl: dir === "rtl",
            pageSize: DEFAULT_PAGE_SIZE,
            rowCount: tableRef.current?.getRowModel().rows.length || propsRef.current.data.length,
            rowIndex: selectionEdge.rowIndex,
          })
        : { columnId: selectionEdge.columnId, rowIndex: selectionEdge.rowIndex };

      selectRange(selectionStart, target);
      scrollSelectionEdgeIntoView(direction, selectionEdge, target);
    },
    [dir, store, propsRef, navigableColumnIds, selectRange, scrollSelectionEdgeIntoView],
  );

  // Returns whether the key was consumed by the search UI.
  const onSearchKeyDown = React.useCallback(
    (event: KeyboardEvent, isCtrlPressed: boolean): boolean => {
      if (!propsRef.current.enableSearch) {
        return false;
      }

      const { key, shiftKey } = event;

      if (isCtrlPressed && !shiftKey && key === SEARCH_SHORTCUT_KEY) {
        event.preventDefault();
        onSearchOpenChange(true);
        return true;
      }

      const currentState = store.getState();
      if (!currentState.searchOpen || currentState.editingCell) {
        return false;
      }

      if (key === "Enter") {
        event.preventDefault();
        if (shiftKey) {
          onNavigateToPrevMatch();
        } else {
          onNavigateToNextMatch();
        }
      } else if (key === "Escape") {
        event.preventDefault();
        onSearchOpenChange(false);
      }
      return true;
    },
    [propsRef, store, onSearchOpenChange, onNavigateToPrevMatch, onNavigateToNextMatch],
  );

  // Returns whether the key was consumed by an editing shortcut.
  const onEditShortcutKeyDown = React.useCallback(
    (event: KeyboardEvent, isCtrlPressed: boolean): boolean => {
      const { key, shiftKey } = event;
      const { enablePaste, readOnly } = propsRef.current;

      if (isCtrlPressed && !shiftKey) {
        const shortcuts = new Map<string, () => void>([
          ["a", selectAll],
          ["c", onCellsCopy],
        ]);
        if (enablePaste && !readOnly) {
          shortcuts.set("v", onCellsPaste);
        }
        if (!readOnly) {
          shortcuts.set("x", onCellsCut);
        }
        const shortcut = shortcuts.get(key);
        if (shortcut) {
          event.preventDefault();
          shortcut();
          return true;
        }
        return false;
      }

      if ((key === "Delete" || key === "Backspace") && !isCtrlPressed && !readOnly) {
        event.preventDefault();
        onCellsClear();
        return true;
      }

      if (key === "Enter" && shiftKey && !readOnly && propsRef.current.onRowAdd) {
        event.preventDefault();
        const focusedColumnId = store.getState().focusedCell?.columnId;
        if (focusedColumnId) {
          onRowAddShortcut(focusedColumnId);
        }
        return true;
      }

      return false;
    },
    [
      propsRef,
      store,
      selectAll,
      onCellsCopy,
      onCellsPaste,
      onCellsCut,
      onCellsClear,
      onRowAddShortcut,
    ],
  );

  // Returns whether the key was consumed by the row-delete shortcut.
  const onRowsDeleteKeyDown = React.useCallback(
    (event: KeyboardEvent, isCtrlPressed: boolean): boolean => {
      const { key } = event;
      if (
        !isCtrlPressed ||
        (key !== "Backspace" && key !== "Delete") ||
        propsRef.current.readOnly ||
        !propsRef.current.onRowsDelete
      ) {
        return false;
      }

      const rowIndices = getRowIndicesToDelete(
        store.getState(),
        tableRef.current?.getRowModel().rows ?? [],
      );
      if (rowIndices.length > 0) {
        event.preventDefault();
        onRowsDelete(rowIndices);
      }
      return true;
    },
    [propsRef, store, onRowsDelete],
  );

  const onDataGridKeyDown = React.useCallback(
    (event: KeyboardEvent) => {
      const { key, ctrlKey, metaKey, shiftKey, altKey } = event;
      const isCtrlPressed = ctrlKey || metaKey;

      if (onSearchKeyDown(event, isCtrlPressed)) {
        return;
      }

      const currentState = store.getState();

      // Enter, Tab and Escape while editing belong to the cell variants, which commit
      // the value before navigating.
      if (currentState.editingCell) {
        return;
      }

      if (onRowsDeleteKeyDown(event, isCtrlPressed)) {
        return;
      }

      if (!currentState.focusedCell) {
        return;
      }

      if (onEditShortcutKeyDown(event, isCtrlPressed)) {
        return;
      }

      if (key === "Escape") {
        event.preventDefault();
        if (getHasSelections(currentState)) {
          onSelectionClear();
        } else {
          blurCell();
        }
        return;
      }

      if (isCtrlPressed && shiftKey && isArrowKey(key)) {
        extendSelectionToEdge(key);
        event.preventDefault();
        return;
      }

      const direction = getKeyboardDirection(key, {
        altKey,
        isCtrlPressed,
        isRtl: dir === "rtl",
        shiftKey,
      });
      if (!direction) {
        return;
      }

      event.preventDefault();

      if (shiftKey && key !== "Tab") {
        extendSelection(direction);
        return;
      }

      if (currentState.selectionState.selectedCells.size > 0) {
        onSelectionClear();
      }
      navigateCell(direction);
    },
    [
      dir,
      store,
      blurCell,
      navigateCell,
      onSelectionClear,
      onRowsDeleteKeyDown,
      onSearchKeyDown,
      onEditShortcutKeyDown,
      extendSelectionToEdge,
      extendSelection,
    ],
  );

  const searchState = React.useMemo<SearchState | undefined>(() => {
    if (!propsRef.current.enableSearch) {
      return;
    }

    return {
      matchIndex,
      onNavigateToNextMatch,
      onNavigateToPrevMatch,
      onSearch,
      onSearchOpenChange,
      onSearchQueryChange,
      searchMatches,
      searchOpen,
      searchQuery,
    };
  }, [
    propsRef,
    searchMatches,
    matchIndex,
    searchOpen,
    onSearchOpenChange,
    searchQuery,
    onSearchQueryChange,
    onSearch,
    onNavigateToNextMatch,
    onNavigateToPrevMatch,
  ]);

  React.useEffect(() => {
    const dataGridElement = dataGridRef.current;
    if (!dataGridElement) {
      return;
    }

    dataGridElement.addEventListener("keydown", onDataGridKeyDown);
    return () => {
      dataGridElement.removeEventListener("keydown", onDataGridKeyDown);
    };
  }, [onDataGridKeyDown]);

  React.useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      const dataGridElement = dataGridRef.current;
      if (!dataGridElement) {
        return;
      }

      const { target } = event;
      if (!(target instanceof HTMLElement)) {
        return;
      }

      const { key, ctrlKey, metaKey, shiftKey } = event;
      const isCommandPressed = ctrlKey || metaKey;

      if (
        propsRef.current.enableSearch &&
        isCommandPressed &&
        !shiftKey &&
        key === SEARCH_SHORTCUT_KEY
      ) {
        const isInInput = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
        const isInDataGrid = dataGridElement.contains(target);
        const isInSearchInput = target.closest('[data-slot="grid-search"]') !== null;

        if (isInDataGrid || isInSearchInput || !isInInput) {
          event.preventDefault();
          event.stopPropagation();

          const nextSearchOpen = !store.getState().searchOpen;
          onSearchOpenChange(nextSearchOpen);

          if (nextSearchOpen && !isInDataGrid && !isInSearchInput) {
            requestAnimationFrame(() => {
              dataGridElement.focus();
            });
          }
          return;
        }
      }

      const isInDataGrid = dataGridElement.contains(target);
      if (!isInDataGrid) {
        return;
      }

      if (key === "Escape" && getHasSelections(store.getState())) {
        event.preventDefault();
        event.stopPropagation();
        onSelectionClear();
      }
    };

    window.addEventListener("keydown", onGlobalKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown, true);
    };
  }, [propsRef, onSearchOpenChange, store, onSelectionClear]);

  React.useEffect(() => {
    const currentState = store.getState();
    const { autoFocus } = propsRef.current;

    const [firstColumnId] = navigableColumnIds;

    if (!autoFocus || data.length === 0 || columns.length === 0 || currentState.focusedCell) {
      return;
    }
    if (!firstColumnId) {
      return;
    }

    const rafId = requestAnimationFrame(() => {
      if (autoFocus === true) {
        focusCell(0, firstColumnId);
        return;
      }

      const { rowIndex, columnId } = autoFocus;
      if (columnId) {
        focusCell(rowIndex ?? 0, columnId);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [store, propsRef, data, columns, navigableColumnIds, focusCell]);

  // Restore focus to container when virtualized cells are unmounted
  React.useEffect(() => {
    const container = dataGridRef.current;
    if (!container) {
      return;
    }

    const onFocusOut = (event: FocusEvent) => {
      if (focusGuardRef.current) {
        return;
      }

      const currentContainer = dataGridRef.current;
      if (!currentContainer) {
        return;
      }

      const currentState = store.getState();

      if (!currentState.focusedCell || currentState.editingCell) {
        return;
      }

      const { relatedTarget } = event;

      const isFocusMovingOutsideGrid =
        !(relatedTarget instanceof Node) || !currentContainer.contains(relatedTarget);

      const isFocusMovingToPopover = getIsInPopover(relatedTarget);

      if (isFocusMovingOutsideGrid && !isFocusMovingToPopover) {
        const { rowIndex, columnId } = currentState.focusedCell;
        const cellKey = getCellKey(rowIndex, columnId);
        const cellElement = cellMapRef.current.get(cellKey);

        requestAnimationFrame(() => {
          if (focusGuardRef.current) {
            return;
          }

          if (cellElement && document.body.contains(cellElement)) {
            cellElement.focus();
          } else {
            currentContainer.focus();
          }
        });
      }
    };

    container.addEventListener("focusout", onFocusOut);

    return () => {
      container.removeEventListener("focusout", onFocusOut);
    };
  }, [store]);

  React.useEffect(() => {
    const onOutsideClick = (event: MouseEvent) => {
      if (event.button === 2) {
        return;
      }

      if (
        dataGridRef.current &&
        (!(event.target instanceof Node) || !dataGridRef.current.contains(event.target))
      ) {
        const elements = document.elementsFromPoint(event.clientX, event.clientY);

        // Compensate for event.target bubbling up
        const isInsidePopover = elements.some((element) => getIsInPopover(element));

        if (!isInsidePopover) {
          blurCell();
          if (getHasSelections(store.getState())) {
            onSelectionClear();
          }
        }
      }
    };

    document.addEventListener("mousedown", onOutsideClick);
    return () => {
      document.removeEventListener("mousedown", onOutsideClick);
    };
  }, [store, blurCell, onSelectionClear]);

  React.useEffect(() => {
    const onSelectStart = (event: Event) => {
      event.preventDefault();
    };

    const onContextMenu = (event: Event) => {
      event.preventDefault();
    };

    const onCleanup = () => {
      document.removeEventListener("selectstart", onSelectStart);
      document.removeEventListener("contextmenu", onContextMenu);
      document.body.style.userSelect = "";
    };

    const onUnsubscribe = store.subscribe(() => {
      const currentState = store.getState();
      if (currentState.selectionState.isSelecting) {
        document.addEventListener("selectstart", onSelectStart);
        document.addEventListener("contextmenu", onContextMenu);
        document.body.style.userSelect = "none";
      } else {
        onCleanup();
      }
    });

    return () => {
      onCleanup();
      onUnsubscribe();
    };
  }, [store]);

  useIsomorphicLayoutEffect(() => {
    const rafId = requestAnimationFrame(() => {
      rowVirtualizer.measure();
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    rowHeight,
    table.state.columnFilters,
    table.state.columnOrder,
    table.state.columnPinning,
    table.state.columnSizing,
    table.state.columnVisibility,
    table.state.rowSelection,
    table.state.sorting,
  ]);

  // Calculate virtual values outside of child render to avoid flushSync issues
  const virtualTotalSize = rowVirtualizer.getTotalSize();
  const virtualItems = rowVirtualizer.getVirtualItems();
  const { measureElement } = rowVirtualizer;

  return React.useMemo(
    () => ({
      activeSearchMatch,
      adjustLayout,
      cellSelectionMap,
      columnSizeVars,
      columns,
      contextMenu,
      dataGridRef,
      dir,
      editingCell,
      focusedCell,
      footerRef,
      generatingCells,
      hasSelection,
      headerRef,
      measureElement,
      onRowAdd: propsRef.current.onRowAdd ? onRowAdd : undefined,
      pasteDialog,
      rowHeight,
      rowMapRef,
      searchMatchesByRow,
      searchState,
      table,
      tableMeta,
      virtualItems,
      virtualTotalSize,
    }),
    [
      propsRef,
      dir,
      table,
      tableMeta,
      virtualTotalSize,
      virtualItems,
      measureElement,
      columns,
      columnSizeVars,
      searchState,
      searchMatchesByRow,
      activeSearchMatch,
      cellSelectionMap,
      hasSelection,
      focusedCell,
      editingCell,
      rowHeight,
      contextMenu,
      pasteDialog,
      adjustLayout,
      onRowAdd,
      generatingCells,
    ],
  );
};

export {
  useDataGrid,
  //
  type UseDataGridProps,
};
