import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import { getIsDataColumn } from "../lib/data-grid-columns";
import { getCellElement } from "../lib/data-grid-dom";
import type { DataGridFeatures } from "../lib/data-grid-features";
import {
  getFocusedCellPosition,
  getHasCellRangeSelection,
  swapItems,
} from "../lib/data-grid-layout";
import type { CellPosition, NavigationDirection } from "../lib/data-grid-types";
import type { DataGridController } from "./data-grid-controller";

/**
 * Spreadsheet keyboard handling: arrows/Home/End/Page keys and Tab navigate, Shift extends the
 * selection, Enter/F2/typing edit, Delete clears, Ctrl+C/X/V/Z/Y/A, Ctrl+F search, Ctrl+Delete
 * deletes rows, Shift+Enter inserts a row. Header cells: arrows move between headers,
 * Shift+arrows reorder columns, Alt+arrows resize them, ArrowDown enters the body.
 */

const SEARCH_SHORTCUT_KEY = "f";
const COLUMN_RESIZE_STEP = 10;
const NAVIGATION_KEYS = new Set([
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
]);

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;

const getIsModifierPressed = (event: KeyboardEvent) => event.ctrlKey || event.metaKey;

/** A key with its modifiers, e.g. `mod+shift+z`, `shift+Enter`, `Delete`. */
const getShortcut = (event: KeyboardEvent): string => {
  const parts: string[] = [];
  if (getIsModifierPressed(event)) {
    parts.push("mod");
  }
  if (event.altKey) {
    parts.push("alt");
  }
  if (event.shiftKey) {
    parts.push("shift");
  }
  parts.push(event.key.length === 1 ? event.key.toLowerCase() : event.key);
  return parts.join("+");
};

const getHeaderColumnId = (target: EventTarget | null): string | undefined =>
  target instanceof Element
    ? target.closest<HTMLElement>('[data-slot="data-grid-header-cell"]')?.dataset.columnId
    : undefined;

const getColumnHeaderTrigger = <TData extends RowData>(
  controller: DataGridController<TData>,
  columnId: string,
): HTMLElement | null =>
  controller.headerRef.current?.querySelector<HTMLElement>(
    `[data-slot="data-grid-header-cell"][data-column-id="${CSS.escape(columnId)}"] :is(button, [role="checkbox"])`,
  ) ?? null;

export const focusColumnHeader = <TData extends RowData>(
  controller: DataGridController<TData>,
  columnId: string,
): boolean => {
  const trigger = getColumnHeaderTrigger(controller, columnId);
  const table = controller.tableRef.current;
  if (!trigger || !table) {
    return false;
  }
  table.resetCellSelection(true);
  table.clearRowSelection();
  table.setEditingCell(null);
  trigger.focus();
  return true;
};

const resizeColumnBy = <TData extends RowData>(
  table: GridTable<TData>,
  columnId: string,
  delta: number,
) => {
  const column = table.getColumn(columnId);
  if (!column?.getCanResize()) {
    return;
  }
  const defaultColumnDef = table.getDefaultColumnDef();
  const minSize = column.columnDef.minSize ?? defaultColumnDef.minSize ?? 0;
  const maxSize = column.columnDef.maxSize ?? defaultColumnDef.maxSize ?? Number.POSITIVE_INFINITY;
  const size = Math.min(Math.max(column.getSize() + delta, minSize), maxSize);
  table.setColumnSizing((previous) => ({ ...previous, [columnId]: size }));
};

/** Swaps a column with its neighbor within its pinning region. */
const moveColumnBy = <TData extends RowData>(
  table: GridTable<TData>,
  columnId: string,
  step: number,
) => {
  const column = table.getColumn(columnId);
  if (!column?.getCanOrder()) {
    return;
  }
  const pinnedPosition = column.getIsPinned();
  const regionColumns = table.getPinnedVisibleLeafColumns(pinnedPosition || "center");
  const target = regionColumns[regionColumns.findIndex((item) => item.id === columnId) + step];
  if (!target?.getCanOrder()) {
    return;
  }

  if (pinnedPosition) {
    table.setColumnPinning((previous) => ({
      ...previous,
      [pinnedPosition]: swapItems(previous[pinnedPosition], columnId, target.id),
    }));
    return;
  }
  const leafColumnIds = table.getAllLeafColumns().map((leafColumn) => leafColumn.id);
  table.setColumnOrder((previous) =>
    swapItems(
      [
        ...previous.filter((id) => leafColumnIds.includes(id)),
        ...leafColumnIds.filter((id) => !previous.includes(id)),
      ],
      columnId,
      target.id,
    ),
  );
};

const handleHeaderArrow = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
  columnId: string,
  focusHeaderAt: (offset: number) => void,
) => {
  const table = controller.tableRef.current;
  const isNext = (event.key === "ArrowRight") !== (controller.dir === "rtl");
  if (!table) {
    return;
  }
  if (event.altKey) {
    resizeColumnBy(table, columnId, isNext ? COLUMN_RESIZE_STEP : -COLUMN_RESIZE_STEP);
  } else if (event.shiftKey) {
    moveColumnBy(table, columnId, isNext ? 1 : -1);
  } else {
    focusHeaderAt(isNext ? 1 : -1);
  }
};

const enterBodyFromHeader = <TData extends RowData>(
  controller: DataGridController<TData>,
  columnId: string | undefined,
) => {
  const firstRowId = controller.getRowIdAt(0);
  if (!firstRowId || !columnId) {
    return;
  }
  controller.tableRef.current?.clearRowSelection();
  controller.focusCell(firstRowId, columnId);
};

/** Tab walks the headers, then enters the body at the first data cell. */
const tabFromHeader = <TData extends RowData>(
  controller: DataGridController<TData>,
  isBackward: boolean,
  isLastHeader: boolean,
  focusHeaderAt: (offset: number) => void,
) => {
  if (isBackward || !isLastHeader) {
    focusHeaderAt(isBackward ? -1 : 1);
    return;
  }
  enterBodyFromHeader(controller, controller.getNavigableColumnIds()[0]);
};

/** Header-row keys. Returns whether the event was handled. */
const handleHeaderKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
  columnId: string,
): boolean => {
  const { altKey, key, shiftKey } = event;
  const isHorizontalArrow = key === "ArrowLeft" || key === "ArrowRight";
  if (getIsModifierPressed(event) || (altKey && (shiftKey || !isHorizontalArrow))) {
    return false;
  }

  const headerColumnIds = controller
    .getColumnIds()
    .filter((id) => getColumnHeaderTrigger(controller, id) !== null);
  const headerIndex = headerColumnIds.indexOf(columnId);
  if (headerIndex === -1) {
    return false;
  }
  const focusHeaderAt = (offset: number) => {
    const target = headerColumnIds[headerIndex + offset];
    if (target) {
      focusColumnHeader(controller, target);
    }
  };

  switch (key) {
    case "ArrowLeft":
    case "ArrowRight": {
      handleHeaderArrow(controller, event, columnId, focusHeaderAt);
      break;
    }
    case "Home": {
      focusHeaderAt(-headerIndex);
      break;
    }
    case "End": {
      focusHeaderAt(headerColumnIds.length - 1 - headerIndex);
      break;
    }
    case "ArrowUp": {
      break;
    }
    case "ArrowDown": {
      // Keeps the header's menu trigger from opening its menu.
      event.stopPropagation();
      enterBodyFromHeader(controller, columnId);
      break;
    }
    case "Escape": {
      controller.dataGridRef.current?.focus();
      break;
    }
    case "Tab": {
      if (shiftKey && headerIndex === 0) {
        controller.skipDataGridTabStop();
        return true;
      }
      tabFromHeader(
        controller,
        shiftKey,
        headerIndex === headerColumnIds.length - 1,
        focusHeaderAt,
      );
      break;
    }
    default: {
      return false;
    }
  }

  event.preventDefault();
  return true;
};

/** Ctrl+F opens search; while it is open, Enter steps through matches and Escape closes it. */
const handleSearchKeyDown = <TData extends RowData>(
  table: GridTable<TData>,
  event: KeyboardEvent,
): boolean => {
  if (
    table.options.enableSearch &&
    getIsModifierPressed(event) &&
    !event.shiftKey &&
    event.key === SEARCH_SHORTCUT_KEY
  ) {
    event.preventDefault();
    table.openSearch();
    return true;
  }
  if (!table.getSearchOpen() || table.getEditingCell()) {
    return false;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (event.shiftKey) {
      table.goToPrevSearchMatch();
    } else {
      table.goToNextSearchMatch();
    }
  } else if (event.key === "Escape") {
    event.preventDefault();
    table.closeSearch();
  }
  return true;
};

const getRowIdsToDelete = <TData extends RowData>(
  table: GridTable<TData>,
  focusedCell: CellPosition | null,
): string[] => {
  if (table.getHasRowSelection()) {
    const rowSelection = table.atoms.rowSelection.get();
    return table
      .getRowModel()
      .rows.filter((row) => rowSelection[row.id])
      .map((row) => row.id);
  }
  if (getHasCellRangeSelection(table.atoms.cellSelection.get())) {
    return [...new Set(table.getSelectedCells().map((cell) => cell.rowId))];
  }
  return focusedCell ? [focusedCell.rowId] : [];
};

/** Ctrl+Backspace / Ctrl+Delete deletes the selected rows (or the focused cell's row). */
const handleRowsDeleteKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  table: GridTable<TData>,
  event: KeyboardEvent,
): boolean => {
  const isDeleteKey = event.key === "Backspace" || event.key === "Delete";
  if (
    !getIsModifierPressed(event) ||
    !isDeleteKey ||
    table.options.readOnly ||
    !table.options.onRowsDelete
  ) {
    return false;
  }
  const rowIds = getRowIdsToDelete(table, getFocusedCellPosition(table.atoms.cellSelection.get()));
  if (rowIds.length > 0) {
    event.preventDefault();
    void controller.deleteRows(rowIds);
  }
  return true;
};

/** Shift+F10 / the context-menu key opens the cell menu at the focused cell. */
const handleContextMenuKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  table: GridTable<TData>,
  event: KeyboardEvent,
  focusedCell: CellPosition,
): boolean => {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) {
    return false;
  }
  event.preventDefault();
  const container = controller.dataGridRef.current;
  const cellElement =
    container && getCellElement(container, focusedCell.rowId, focusedCell.columnId);
  if (cellElement) {
    const rect = cellElement.getBoundingClientRect();
    table.openContextMenu({ x: controller.dir === "rtl" ? rect.right : rect.left, y: rect.bottom });
  }
  return true;
};

const clearSelectedCells = <TData extends RowData>(table: GridTable<TData>) => {
  const cells = table.getSelectedCells();
  if (cells.length === 0) {
    return;
  }
  table.clearCells(cells);
  if (table.getHasCellRangeSelection()) {
    table.clearSelection();
  }
  if (table.getCutCellGrid().length > 0) {
    table.resetCutCellGrid(true);
  }
};

const insertRowBelow = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
  focusedCell: CellPosition,
  isUtilityCellFocused: boolean,
) => {
  const columnId = isUtilityCellFocused
    ? controller.getNavigableColumnIds()[0]
    : focusedCell.columnId;
  void controller.addRow(
    { afterRowId: focusedCell.rowId, event, reason: "insert-below" },
    (result) => columnId ?? result.columnId,
  );
};

/**
 * Commands on the focused cell / selection. Returns whether the key was a command, in which
 * case the event has been handled (and default-prevented when acted on).
 */
const handleCommandKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  table: GridTable<TData>,
  event: KeyboardEvent,
  focusedCell: CellPosition,
): boolean => {
  const isUtilityCellFocused = !controller.getIsDataColumnId(focusedCell.columnId);
  const canEdit = !table.getIsReadOnly();
  const canCopy = !isUtilityCellFocused || table.getHasRowSelection();
  const clear = canEdit && !isUtilityCellFocused ? () => clearSelectedCells(table) : null;
  const redo = canEdit ? () => table.redo() : null;
  const commands = new Map<string, (() => void) | null>([
    ["Backspace", clear],
    ["Delete", clear],
    ["mod+a", () => table.selectAllDataCells()],
    [
      "mod+c",
      canCopy
        ? () => {
            void table.copySelectedCells();
          }
        : null,
    ],
    ["mod+shift+z", redo],
    [
      "mod+v",
      canEdit && table.options.enablePaste && !isUtilityCellFocused
        ? () => {
            void table.pasteCells();
          }
        : null,
    ],
    [
      "mod+x",
      canEdit && canCopy
        ? () => {
            void table.cutSelectedCells();
          }
        : null,
    ],
    ["mod+y", redo],
    ["mod+z", canEdit ? () => table.undo() : null],
    [
      "shift+Enter",
      canEdit && controller.canAddRow
        ? () => insertRowBelow(controller, event, focusedCell, isUtilityCellFocused)
        : null,
    ],
  ]);

  const shortcut = getShortcut(event);
  if (!commands.has(shortcut)) {
    return false;
  }
  const command = commands.get(shortcut);
  if (command) {
    event.preventDefault();
    command();
  }
  return true;
};

const getVerticalDirection = (event: KeyboardEvent, isUp: boolean): NavigationDirection => {
  if (event.altKey && !getIsModifierPressed(event) && !event.shiftKey) {
    return isUp ? "pageup" : "pagedown";
  }
  if (getIsModifierPressed(event)) {
    return isUp ? "ctrl+up" : "ctrl+down";
  }
  return isUp ? "up" : "down";
};

const getHorizontalDirection = (
  event: KeyboardEvent,
  isLeft: boolean,
  isRtl: boolean,
): NavigationDirection => {
  if (!getIsModifierPressed(event)) {
    return isLeft ? "left" : "right";
  }
  return isLeft === isRtl ? "end" : "home";
};

/** The navigation a key asks for, or `null` when it is not a navigation key. */
const getNavigationDirection = (
  event: KeyboardEvent,
  isRtl: boolean,
): NavigationDirection | null => {
  const isModifierPressed = getIsModifierPressed(event);
  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown": {
      return getVerticalDirection(event, event.key === "ArrowUp");
    }
    case "ArrowLeft":
    case "ArrowRight": {
      return getHorizontalDirection(event, event.key === "ArrowLeft", isRtl);
    }
    case "Home": {
      return isModifierPressed ? "ctrl+home" : "home";
    }
    case "End": {
      return isModifierPressed ? "ctrl+end" : "end";
    }
    case "PageUp": {
      return event.altKey ? "pageleft" : "pageup";
    }
    case "PageDown": {
      return event.altKey ? "pageright" : "pagedown";
    }
    case "Tab": {
      if (isModifierPressed || event.altKey) {
        return null;
      }
      return event.shiftKey ? "shift+tab" : "tab";
    }
    default: {
      return null;
    }
  }
};

const handleEscapeKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  table: GridTable<TData>,
  event: KeyboardEvent,
) => {
  event.preventDefault();
  if (table.getHasCellRangeSelection() || table.getHasRowSelection()) {
    table.clearSelection();
    return;
  }
  controller.blurCell();
  controller.dataGridRef.current?.focus();
};

const handleNavigationKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  table: GridTable<TData>,
  event: KeyboardEvent,
  focusedCell: CellPosition,
) => {
  if (event.key === "Escape") {
    handleEscapeKeyDown(controller, table, event);
    return;
  }
  const direction = getNavigationDirection(event, controller.dir === "rtl");
  if (!direction) {
    return;
  }
  if (
    direction === "up" &&
    !event.shiftKey &&
    controller.getRowIndex(focusedCell.rowId) === 0 &&
    focusColumnHeader(controller, focusedCell.columnId)
  ) {
    event.preventDefault();
    return;
  }
  const isTab = direction === "tab" || direction === "shift+tab";
  if (isTab && !table.getNavigationTarget(focusedCell, direction)) {
    if (event.shiftKey) {
      controller.skipDataGridTabStop();
    }
    return;
  }

  event.preventDefault();
  const extend = event.shiftKey && !isTab;
  if (!extend && table.getHasCellRangeSelection()) {
    table.clearSelection();
  }
  table.navigate(direction, {
    extend,
    pageSize: controller.rowVirtualizerRef.current?.getVirtualItems().length,
  });
};

const onDataGridKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
) => {
  const table = controller.tableRef.current;
  if (!table || handleSearchKeyDown(table, event) || table.getEditingCell()) {
    return;
  }
  const headerColumnId = getHeaderColumnId(event.target);
  if (headerColumnId && handleHeaderKeyDown(controller, event, headerColumnId)) {
    return;
  }
  if (handleRowsDeleteKeyDown(controller, table, event)) {
    return;
  }
  const focusedCell = getFocusedCellPosition(table.atoms.cellSelection.get());
  if (!focusedCell) {
    return;
  }
  if (!headerColumnId && handleContextMenuKeyDown(controller, table, event, focusedCell)) {
    return;
  }
  const isUtilityCellFocused = !getIsDataColumn(table.getColumn(focusedCell.columnId));
  if (isUtilityCellFocused && event.shiftKey && NAVIGATION_KEYS.has(event.key)) {
    // Range selection starts from data cells only.
    event.preventDefault();
    return;
  }
  if (handleCommandKeyDown(controller, table, event, focusedCell)) {
    return;
  }
  handleNavigationKeyDown(controller, table, event, focusedCell);
};

/** Ctrl+F toggles search from anywhere outside a text field; Escape clears grid selections. */
const onGlobalKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
) => {
  const container = controller.dataGridRef.current;
  const table = controller.tableRef.current;
  const { target } = event;
  if (!container || !table || !(target instanceof HTMLElement)) {
    return;
  }
  const isInDataGrid = container.contains(target);

  if (
    table.options.enableSearch &&
    getIsModifierPressed(event) &&
    !event.shiftKey &&
    event.key === SEARCH_SHORTCUT_KEY
  ) {
    const isInTextField = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
    const isInSearch = target.closest('search, [role="search"]') !== null;
    if (!isInDataGrid && !isInSearch && isInTextField) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (table.getSearchOpen()) {
      table.closeSearch();
      return;
    }
    table.openSearch();
    if (!isInDataGrid && !isInSearch) {
      requestAnimationFrame(() => container.focus());
    }
    return;
  }

  if (
    isInDataGrid &&
    event.key === "Escape" &&
    (table.getHasCellRangeSelection() || table.getHasRowSelection())
  ) {
    event.preventDefault();
    event.stopPropagation();
    table.clearSelection();
  }
};

export const useDataGridKeyboard = <TData extends RowData>(
  controller: DataGridController<TData>,
): void => {
  React.useEffect(() => {
    const container = controller.dataGridRef.current;
    if (!container) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => onDataGridKeyDown(controller, event);
    container.addEventListener("keydown", onKeyDown);
    return () => container.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onGlobalKeyDown(controller, event);
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [controller]);
};
