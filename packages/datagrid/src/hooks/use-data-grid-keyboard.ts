import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import {
  getColumnSizeBounds,
  getDataColumnIds,
  getDisplayColumns,
  getIsDataColumn,
  getRowIndexById,
  moveColumnBy,
} from "../lib/data-grid-columns";
import { getCellElement } from "../lib/data-grid-dom";
import type { DataGridFeatures } from "../lib/data-grid-features";
import { getSelectionTargetRows } from "../lib/data-grid-selection";
import type { CellPosition, NavigationDirection } from "../lib/data-grid-types";
import type { DataGridController } from "./data-grid-controller";

/**
 * Spreadsheet keyboard handling: arrows/Home/End/Page keys and Tab navigate (Alt+arrows and
 * Alt+PageUp/PageDown page), Shift extends the selection, Escape cancels a pending cut, then
 * clears the selection, Delete clears cells, Ctrl+C/X/V/Z/Y/A, Ctrl+Delete deletes rows,
 * Shift+Enter adds a row, Shift+F10 / the context-menu key opens the cell menu. Header cells:
 * arrows move between headers, Shift+arrows reorder unpinned columns, Alt+arrows resize them,
 * ArrowDown enters the body. Starting an edit (Enter, F2, typing) is the cell wrapper's job.
 */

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

const HEADER_CELL_SELECTOR = '[data-slot="data-grid-header-cell"]';
const HEADER_TRIGGER_SELECTOR = ':is(button, [role="checkbox"])';

const getHeaderColumnId = (target: EventTarget | null): string | undefined =>
  target instanceof Element
    ? target.closest<HTMLElement>(HEADER_CELL_SELECTOR)?.dataset.columnId
    : undefined;

const getColumnHeaderTrigger = <TData extends RowData>(
  controller: DataGridController<TData>,
  columnId: string,
): HTMLElement | null =>
  controller.headerRef.current?.querySelector<HTMLElement>(
    `${HEADER_CELL_SELECTOR}[data-column-id="${CSS.escape(columnId)}"] ${HEADER_TRIGGER_SELECTOR}`,
  ) ?? null;

/** Columns whose header has a focusable control, in display order (mounted headers only). */
const getFocusableHeaderColumnIds = <TData extends RowData>(
  controller: DataGridController<TData>,
): string[] => {
  const focusable = new Set<string>();
  for (const cell of controller.headerRef.current?.querySelectorAll<HTMLElement>(
    HEADER_CELL_SELECTOR,
  ) ?? []) {
    if (cell.dataset.columnId && cell.querySelector(HEADER_TRIGGER_SELECTOR)) {
      focusable.add(cell.dataset.columnId);
    }
  }
  return getDisplayColumns(controller.getTable()).flatMap((column) =>
    focusable.has(column.id) ? [column.id] : [],
  );
};

const focusColumnHeader = <TData extends RowData>(
  controller: DataGridController<TData>,
  columnId: string,
): boolean => {
  const trigger = getColumnHeaderTrigger(controller, columnId);
  if (!trigger) {
    return false;
  }
  // Checked rows stay; an edit still open commits (the selection guard).
  controller.getTable().select({ cell: null, type: "focus" });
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
  const { max, min } = getColumnSizeBounds(column);
  const size = Math.min(Math.max(column.getSize() + delta, min), max);
  table.setColumnSizing((previous) => ({ ...previous, [columnId]: size }));
};

const handleHeaderArrow = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
  columnId: string,
  focusHeaderAt: (offset: number) => void,
) => {
  const table = controller.getTable();
  const isNext = event.key === "ArrowRight";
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
  const firstRowId = controller.getTable().getRowModel().rows[0]?.id;
  if (!firstRowId || !columnId) {
    return;
  }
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
  enterBodyFromHeader(controller, getDataColumnIds(controller.getTable())[0]);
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

  const headerColumnIds = getFocusableHeaderColumnIds(controller);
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

/** Ctrl+Backspace / Ctrl+Delete deletes the selected rows (or the focused cell's row). */
const handleRowsDeleteKeyDown = <TData extends RowData>(
  table: GridTable<TData>,
  event: KeyboardEvent,
): boolean => {
  const isDeleteKey = event.key === "Backspace" || event.key === "Delete";
  if (!getIsModifierPressed(event) || !isDeleteKey || !table.getCanDeleteRows()) {
    return false;
  }
  const rowIds = getSelectionTargetRows(table);
  if (rowIds.length > 0) {
    event.preventDefault();
    void table.deleteRows(rowIds);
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
    table.openContextMenu({ x: rect.left, y: rect.bottom });
  }
  return true;
};

/**
 * Commands on the focused cell / selection. Returns whether the key was a command, in which
 * case the event has been handled (and default-prevented when acted on).
 */
const handleCommandKeyDown = <TData extends RowData>(
  table: GridTable<TData>,
  event: KeyboardEvent,
  focusedCell: CellPosition,
  isUtilityCellFocused: boolean,
): boolean => {
  const canEdit = !table.getIsReadOnly();
  const canCopy = !isUtilityCellFocused || table.getSelection().kind === "rows";
  const clear = canEdit && !isUtilityCellFocused ? () => table.clearSelectedCells() : null;
  const { onRedo, onUndo } = table.options;
  const redo = canEdit && onRedo ? onRedo : null;
  const commands: [HotkeyChord, (() => void) | null][] = [
    ["Backspace", clear],
    ["Delete", clear],
    ["Mod+A", () => table.select({ type: "all-cells" })],
    [
      "Mod+C",
      canCopy
        ? () => {
            void table.copySelectedCells();
          }
        : null,
    ],
    ["Mod+Shift+Z", redo],
    [
      "Mod+V",
      canEdit && !isUtilityCellFocused
        ? () => {
            void table.pasteCells();
          }
        : null,
    ],
    [
      "Mod+X",
      canEdit && canCopy
        ? () => {
            void table.cutSelectedCells();
          }
        : null,
    ],
    ["Mod+Y", redo],
    ["Mod+Z", canEdit && onUndo ? onUndo : null],
    [
      "Shift+Enter",
      // Held while adding or repeating, so the cell wrapper's Enter doesn't open an editor.
      table.getRowAddStatus().kind === "unavailable"
        ? null
        : () => {
            if (!event.repeat) {
              void table.addRow({
                columnId: isUtilityCellFocused ? undefined : focusedCell.columnId,
              });
            }
          },
    ],
  ];

  const match = commands.find(([hotkey]) => matchesKeyboardEvent(event, hotkey));
  if (!match) {
    return false;
  }
  const [, command] = match;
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

const getHorizontalDirection = (event: KeyboardEvent, isLeft: boolean): NavigationDirection => {
  if (!getIsModifierPressed(event)) {
    return isLeft ? "left" : "right";
  }
  return isLeft ? "home" : "end";
};

const getNavigationDirection = (event: KeyboardEvent): NavigationDirection | null => {
  const isModifierPressed = getIsModifierPressed(event);
  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown": {
      return getVerticalDirection(event, event.key === "ArrowUp");
    }
    case "ArrowLeft":
    case "ArrowRight": {
      return getHorizontalDirection(event, event.key === "ArrowLeft");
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

/** Escape with nothing but the focused cell selected (`onGlobalKeyDown` clears selections). */
const handleEscapeKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
) => {
  event.preventDefault();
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
    handleEscapeKeyDown(controller, event);
    return;
  }
  const direction = getNavigationDirection(event);
  if (!direction) {
    return;
  }
  if (
    direction === "up" &&
    !event.shiftKey &&
    getRowIndexById(table, focusedCell.rowId) === 0 &&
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
  table.navigate(direction, {
    extend: event.shiftKey && !isTab,
    pageSize: controller.rowVirtualizerRef.current?.getVirtualItems().length,
  });
};

const onDataGridKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
) => {
  const table = controller.getTable();
  if (table.getEditSession()) {
    return;
  }
  const headerColumnId = getHeaderColumnId(event.target);
  if (headerColumnId && handleHeaderKeyDown(controller, event, headerColumnId)) {
    return;
  }
  if (handleRowsDeleteKeyDown(table, event)) {
    return;
  }
  const focusedCell = table.getSelection().focus;
  if (!focusedCell || headerColumnId) {
    return;
  }
  if (handleContextMenuKeyDown(controller, table, event, focusedCell)) {
    return;
  }
  const isUtilityCellFocused = !getIsDataColumn(
    table.getAllFlatColumnsById()[focusedCell.columnId],
  );
  if (isUtilityCellFocused && event.shiftKey && NAVIGATION_KEYS.has(event.key)) {
    // Range selection starts from data cells only.
    event.preventDefault();
    return;
  }
  if (handleCommandKeyDown(table, event, focusedCell, isUtilityCellFocused)) {
    return;
  }
  handleNavigationKeyDown(controller, table, event, focusedCell);
};

/**
 * Escape inside the grid cancels a pending cut, else clears its selections. An open editor keeps
 * its Escape, and a portalled dialog's Escape never reaches here (it is outside the grid).
 */
const onGlobalKeyDown = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: KeyboardEvent,
) => {
  const container = controller.dataGridRef.current;
  const { target } = event;
  if (
    !container ||
    !(target instanceof HTMLElement) ||
    !container.contains(target) ||
    event.key !== "Escape"
  ) {
    return;
  }

  const table = controller.getTable();
  if (!table.getEditSession() && table.cancelCut()) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (table.getSelection().kind !== "none") {
    event.preventDefault();
    event.stopPropagation();
    table.select({ type: "clear" });
  }
};

export const useDataGridKeyboard = <TData extends RowData>(
  controller: DataGridController<TData>,
): void => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the grid container's keydown listener
  React.useEffect(() => {
    const container = controller.dataGridRef.current;
    if (!container) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => onDataGridKeyDown(controller, event);
    container.addEventListener("keydown", onKeyDown);
    return () => container.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the window's keydown listener, in the capture phase, so Escape inside the grid reaches the grid before any other handler
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onGlobalKeyDown(controller, event);
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [controller]);
};
