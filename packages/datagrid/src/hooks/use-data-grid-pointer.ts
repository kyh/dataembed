import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import { getColumnsWidth } from "../lib/data-grid-columns";
import { getIsEventOnScrollbar, getIsInPopover } from "../lib/data-grid-dom";
import type { DataGridFeatures } from "../lib/data-grid-features";
import {
  getCellKey,
  getFocusedCellPosition,
  getHasCellRangeSelection,
  getSelectionEdgePosition,
} from "../lib/data-grid-layout";
import type { CellPosition } from "../lib/data-grid-types";
import type { DataGridController } from "./data-grid-controller";

/**
 * Pointer handling for the grid body: click to focus, click again (or double-click) to edit,
 * Ctrl/Cmd-click to toggle cells, Shift-click and drag to select ranges (auto-scrolling near
 * the edges), right-click for the context menu, and clicks outside to blur.
 */

const AUTO_SCROLL_EDGE_ZONE = 50;
const AUTO_SCROLL_SPEED_RAMP_ZONE = AUTO_SCROLL_EDGE_ZONE * 3;
const AUTO_SCROLL_MIN_SPEED = 8;
const AUTO_SCROLL_MAX_SPEED = 40;
const AUTO_SCROLL_SELECTION_THROTTLE_MS = 32;
const CELL_SELECTOR = '[data-slot="data-grid-cell-wrapper"], [data-slot="data-grid-cell-preview"]';

type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;

/** The data cell an event happened in, unless it is the cell being edited. */
const getEventCell = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: React.SyntheticEvent,
): CellPosition | null => {
  const container = controller.dataGridRef.current;
  const { target } = event;
  if (!container || !(target instanceof Element) || !container.contains(target)) {
    return null;
  }
  const cellElement = target.closest<HTMLElement>(CELL_SELECTOR);
  if (!cellElement) {
    return null;
  }

  let { columnId, rowId } = cellElement.dataset;
  if (cellElement.dataset.slot === "data-grid-cell-preview") {
    const rowIndex = cellElement.closest<HTMLElement>('[data-slot="data-grid-row"]')?.dataset.index;
    rowId =
      rowIndex === undefined
        ? undefined
        : controller.tableRef.current?.getRowModel().rows[Number(rowIndex)]?.id;
    columnId = cellElement.parentElement?.dataset.columnId;
  }
  if (!rowId || !columnId) {
    return null;
  }
  const editingCell = controller.tableRef.current?.getEditingCell();
  return editingCell?.rowId === rowId && editingCell.columnId === columnId
    ? null
    : { columnId, rowId };
};

const getPressedCell = <TData extends RowData>(
  controller: DataGridController<TData>,
  event: React.MouseEvent<HTMLElement>,
): CellPosition | null => (getIsEventOnScrollbar(event) ? null : getEventCell(controller, event));

const onCellClick = <TData extends RowData>(
  controller: DataGridController<TData>,
  cell: CellPosition,
  event: React.MouseEvent,
) => {
  const table = controller.tableRef.current;
  if (event.button === 2 || !table) {
    return;
  }
  const { columnId, rowId } = cell;
  const ranges = table.atoms.cellSelection.get();
  const focused = getFocusedCellPosition(ranges);

  if (event.ctrlKey || event.metaKey) {
    table.selectCellRange(
      { anchorColumnId: columnId, anchorRowId: rowId, focusColumnId: columnId, focusRowId: rowId },
      { mode: table.getIsCellSelected(rowId, columnId) ? "exclude" : "include" },
    );
    table.setEditingCell(null);
    controller.focusCellElement(cell);
    return;
  }
  if (event.shiftKey && focused) {
    table.extendCellSelectionTo(cell);
    controller.focusCellElement(focused, false);
    return;
  }

  table.clearRowSelection();
  if (
    !getHasCellRangeSelection(ranges) &&
    focused?.rowId === rowId &&
    focused.columnId === columnId
  ) {
    controller.startEditing(rowId, columnId);
  } else {
    controller.focusCell(rowId, columnId);
  }
};

const onCellMouseEnter = <TData extends RowData>(
  controller: DataGridController<TData>,
  cell: CellPosition,
) => {
  const dragStartCell = controller.tableRef.current?.getCellDragAnchor();
  if (!dragStartCell) {
    return;
  }
  const focused = controller.getFocusedCell();
  if (focused?.rowId !== dragStartCell.rowId || focused.columnId !== dragStartCell.columnId) {
    controller.tableRef.current?.setEditingCell(null);
    controller.focusCellElement(dragStartCell, false);
  }
  controller.selectRange(dragStartCell, cell);
};

const onCellContextMenu = <TData extends RowData>(
  controller: DataGridController<TData>,
  cell: CellPosition,
  event: React.MouseEvent,
) => {
  event.preventDefault();
  event.stopPropagation();
  const table = controller.tableRef.current;
  if (!table) {
    return;
  }
  if (!table.getIsCellSelected(cell.rowId, cell.columnId)) {
    table.setFocusedCell(cell.rowId, cell.columnId);
  }
  table.openContextMenu({ x: event.clientX, y: event.clientY });
};

/** Delegated event handlers for the grid body (one set for all cells). */
export const useDataGridBodyHandlers = <TData extends RowData>(
  controller: DataGridController<TData>,
): React.ComponentProps<"div"> => {
  const hoveredCellKeyRef = React.useRef<string | null>(null);

  return React.useMemo(
    () => ({
      onClick: (event) => {
        const cell = getPressedCell(controller, event);
        if (cell) {
          event.preventDefault();
          onCellClick(controller, cell, event);
        }
      },
      onContextMenu: (event) => {
        const cell = getEventCell(controller, event);
        if (cell) {
          onCellContextMenu(controller, cell, event);
        }
      },
      onDoubleClick: (event) => {
        const cell = getPressedCell(controller, event);
        if (cell && !event.defaultPrevented) {
          event.preventDefault();
          controller.startEditing(cell.rowId, cell.columnId);
        }
      },
      onMouseDown: (event) => {
        const cell = getPressedCell(controller, event);
        if (!cell || event.button === 2) {
          return;
        }
        event.preventDefault();
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) {
          controller.tableRef.current?.startCellDrag(cell);
        }
      },
      onMouseLeave: () => {
        hoveredCellKeyRef.current = null;
      },
      onMouseOver: (event) => {
        const cell = getEventCell(controller, event);
        const cellKey = cell ? getCellKey(cell.rowId, cell.columnId) : null;
        if (cellKey === hoveredCellKeyRef.current) {
          return;
        }
        hoveredCellKeyRef.current = cellKey;
        if (cell) {
          onCellMouseEnter(controller, cell);
        }
      },
      onMouseUp: (event) => {
        if (getEventCell(controller, event)) {
          controller.tableRef.current?.endCellDrag();
        }
      },
    }),
    [controller],
  );
};

interface AutoScrollLayout {
  endPinnedWidth: number;
  footerHeight: number;
  headerHeight: number;
  rect: DOMRect;
  startPinnedWidth: number;
}

const getAutoScrollSpeed = (distance: number): number => {
  const ramp = Math.min(distance / AUTO_SCROLL_SPEED_RAMP_ZONE, 1);
  return Math.round(AUTO_SCROLL_MIN_SPEED + (AUTO_SCROLL_MAX_SPEED - AUTO_SCROLL_MIN_SPEED) * ramp);
};

const getEdgeDelta = (position: number, start: number, end: number): number => {
  if (position < start) {
    return -getAutoScrollSpeed(start - position);
  }
  return position > end ? getAutoScrollSpeed(position - end) : 0;
};

/** The column under the pointer while drag-selecting, accounting for pinned regions and RTL. */
const getColumnIdAtPointer = <TData extends RowData>(
  table: GridTable<TData>,
  container: HTMLElement,
  layout: AutoScrollLayout,
  pointerX: number,
  isRtl: boolean,
): string | undefined => {
  const { rect } = layout;
  const relativeX = Math.max(0, Math.min(pointerX, rect.right) - rect.left);
  const leftZone = isRtl ? layout.endPinnedWidth : layout.startPinnedWidth;
  const rightZone = isRtl ? layout.startPinnedWidth : layout.endPinnedWidth;

  const pickColumn = (
    columns: ReturnType<GridTable<TData>["getStartVisibleLeafColumns"]>,
    offset: number,
  ) => {
    let edge = 0;
    for (const column of columns) {
      edge += column.getSize();
      if (offset < edge) {
        return column.id;
      }
    }
    return columns.at(-1)?.id;
  };

  if (relativeX < leftZone) {
    return pickColumn(
      isRtl ? table.getEndVisibleLeafColumns() : table.getStartVisibleLeafColumns(),
      relativeX,
    );
  }
  if (relativeX > rect.width - rightZone) {
    return pickColumn(
      isRtl ? table.getStartVisibleLeafColumns() : table.getEndVisibleLeafColumns(),
      relativeX - (rect.width - rightZone),
    );
  }

  const distanceFromLeft = relativeX - leftZone;
  const centerWidth = rect.width - leftZone - rightZone;
  const scrollFromStart = isRtl
    ? Math.abs(container.scrollLeft) + (centerWidth - distanceFromLeft)
    : container.scrollLeft + distanceFromLeft;
  return pickColumn(table.getCenterVisibleLeafColumns(), scrollFromStart);
};

/**
 * While drag-selecting: stops text selection and the native context menu, and scrolls the grid
 * when the pointer nears an edge, extending the selection to the cell under the pointer.
 */
export const useDataGridDragSelection = <TData extends RowData>(
  controller: DataGridController<TData>,
): void => {
  React.useEffect(() => {
    const table = controller.tableRef.current;
    if (!table) {
      return;
    }
    const preventDefault = (event: Event) => event.preventDefault();
    const stopSuppressing = () => {
      document.removeEventListener("selectstart", preventDefault);
      document.removeEventListener("contextmenu", preventDefault);
      document.body.style.userSelect = "";
    };
    const subscription = table.atoms.cellDragAnchor.subscribe(() => {
      if (table.atoms.cellDragAnchor.get()) {
        document.addEventListener("selectstart", preventDefault);
        document.addEventListener("contextmenu", preventDefault);
        document.body.style.userSelect = "none";
      } else {
        stopSuppressing();
      }
    });
    return () => {
      stopSuppressing();
      subscription.unsubscribe();
    };
  }, [controller]);

  React.useEffect(() => {
    const table = controller.tableRef.current;
    if (!table) {
      return;
    }
    let frame = 0;
    let pointer: { x: number; y: number } | null = null;
    let layout: AutoScrollLayout | null = null;
    let lastSelectionTime = 0;
    let resizeObserver: ResizeObserver | null = null;

    const measure = () => {
      const container = controller.dataGridRef.current;
      if (!container) {
        return;
      }
      layout = {
        endPinnedWidth: getColumnsWidth(table.getEndVisibleLeafColumns()),
        footerHeight: controller.footerRef.current?.getBoundingClientRect().height ?? 0,
        headerHeight: controller.headerRef.current?.getBoundingClientRect().height ?? 0,
        rect: container.getBoundingClientRect(),
        startPinnedWidth: getColumnsWidth(table.getStartVisibleLeafColumns()),
      };
    };

    const extendSelectionToPointer = (
      container: HTMLElement,
      current: AutoScrollLayout,
      x: number,
      y: number,
      isRtl: boolean,
    ) => {
      const now = performance.now();
      const anchor = table.atoms.cellDragAnchor.get();
      if (!anchor || now - lastSelectionTime < AUTO_SCROLL_SELECTION_THROTTLE_MS) {
        return;
      }
      const { rows } = table.getRowModel();
      const top = current.rect.top + current.headerHeight;
      const bottom = current.rect.bottom - current.footerHeight;
      const offsetY = container.scrollTop + (Math.max(top, Math.min(y, bottom)) - top);
      const rowIndex = Math.max(
        0,
        Math.min(Math.floor(offsetY / table.getRowSize()), rows.length - 1),
      );
      const rowId = rows[rowIndex]?.id;
      const edge = getSelectionEdgePosition(table.atoms.cellSelection.get());
      const columnId = getColumnIdAtPointer(table, container, current, x, isRtl) ?? edge?.columnId;
      if (rowId && columnId && (rowId !== edge?.rowId || columnId !== edge.columnId)) {
        controller.selectRange(anchor, { columnId, rowId });
        lastSelectionTime = now;
      }
    };

    const tick = () => {
      const container = controller.dataGridRef.current;
      frame = requestAnimationFrame(tick);
      if (!container || !pointer || !layout) {
        return;
      }
      const isRtl = controller.dir === "rtl" || container.scrollLeft < 0;
      const { rect } = layout;
      const deltaY = getEdgeDelta(
        pointer.y,
        rect.top + layout.headerHeight,
        rect.bottom - layout.footerHeight,
      );
      const deltaX = getEdgeDelta(
        pointer.x,
        rect.left + (isRtl ? layout.endPinnedWidth : layout.startPinnedWidth),
        rect.right - (isRtl ? layout.startPinnedWidth : layout.endPinnedWidth),
      );
      if (deltaX === 0 && deltaY === 0) {
        return;
      }
      container.scrollTop += deltaY;
      container.scrollLeft += deltaX;
      extendSelectionToPointer(container, layout, pointer.x, pointer.y, isRtl);
    };

    let listeners: AbortController | null = null;
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = null;
      layout = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      listeners?.abort();
      listeners = null;
    };
    const start = () => {
      const container = controller.dataGridRef.current;
      if (frame !== 0 || !container) {
        return;
      }
      lastSelectionTime = 0;
      measure();
      resizeObserver = new ResizeObserver(measure);
      resizeObserver.observe(container);
      listeners = new AbortController();
      const { signal } = listeners;
      document.addEventListener(
        "mousemove",
        (event) => {
          pointer = { x: event.clientX, y: event.clientY };
        },
        { signal },
      );
      document.addEventListener(
        "mouseup",
        () => {
          stop();
          table.endCellDrag();
        },
        { signal },
      );
      frame = requestAnimationFrame(tick);
    };

    if (table.atoms.cellDragAnchor.get()) {
      start();
    }
    const subscription = table.atoms.cellDragAnchor.subscribe(() => {
      if (table.atoms.cellDragAnchor.get()) {
        start();
      } else {
        stop();
      }
    });
    return () => {
      stop();
      subscription.unsubscribe();
    };
  }, [controller]);
};

/** A mousedown outside the grid (and outside its popovers) blurs the cell and clears selection. */
export const useDataGridOutsideClick = <TData extends RowData>(
  controller: DataGridController<TData>,
): void => {
  React.useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      const container = controller.dataGridRef.current;
      const { target } = event;
      if (
        event.button === 2 ||
        !container ||
        !(target instanceof Node) ||
        container.contains(target)
      ) {
        return;
      }
      const isInsidePopover = document
        .elementsFromPoint(event.clientX, event.clientY)
        .some((element) => getIsInPopover(element));
      if (isInsidePopover) {
        return;
      }
      const table = controller.tableRef.current;
      const hasSelection = table?.getHasCellRangeSelection() || table?.getHasRowSelection();
      controller.blurCell();
      if (hasSelection) {
        table?.clearSelection();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [controller]);
};
