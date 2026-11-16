import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getDataColumnIds } from "../lib/data-grid-columns";
import {
  getCellKey,
  getFocusedCellPosition,
  getSelectionEdgePosition,
} from "../lib/data-grid-layout";
import type { CellPosition } from "../lib/data-grid-types";
import type { DataGridController } from "./data-grid-controller";

/**
 * Keeps DOM focus in step with grid state: the focused cell gets real focus (so screen readers
 * and the keyboard handlers follow it), focus comes back to it after editors and the paste
 * dialog close, and tabbing into the grid lands on the first visible cell.
 */

const getCellPositionKey = (cell: CellPosition | null) =>
  cell ? getCellKey(cell.rowId, cell.columnId) : null;

/**
 * Index of the first row whose top edge is inside the viewport (below the sticky header). Rows
 * have a fixed height, so it follows from the scroll position.
 */
const getFirstVisibleRowIndex = <TData extends RowData>(
  controller: DataGridController<TData>,
  rowCount: number,
  rowSize: number,
): number => {
  const scrollTop = controller.dataGridRef.current?.scrollTop ?? 0;
  return Math.max(0, Math.min(rowCount - 1, Math.ceil((scrollTop - 1) / rowSize)));
};

/** Keyboard focus entering the grid container moves on to the focused (or first) cell. */
const useFocusOnEnter = <TData extends RowData>(controller: DataGridController<TData>) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the grid container's focus and pointer listeners
  React.useEffect(() => {
    const container = controller.dataGridRef.current;
    if (!container) {
      return;
    }
    let isPointerFocus = false;
    const onPointerDown = () => {
      isPointerFocus = true;
    };
    const onPointerUp = () => {
      isPointerFocus = false;
    };
    const onFocus = (event: FocusEvent) => {
      const wasPointerFocus = isPointerFocus;
      isPointerFocus = false;
      const { relatedTarget } = event;
      const table = controller.getTable();
      if (
        wasPointerFocus ||
        !(relatedTarget instanceof Node) ||
        container.contains(relatedTarget) ||
        table.getEditSession()
      ) {
        return;
      }
      const { focus } = table.getSelection();
      if (focus) {
        controller.focusCellElement(focus);
        return;
      }
      const [firstColumnId] = getDataColumnIds(table);
      const { rows } = table.getRowModel();
      const firstVisibleRowId =
        rows[getFirstVisibleRowIndex(controller, rows.length, table.getRowSize())]?.id;
      if (firstColumnId && firstVisibleRowId) {
        controller.focusCell(firstVisibleRowId, firstColumnId);
      }
    };

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("focus", onFocus);
    return () => {
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("focus", onFocus);
    };
  }, [controller]);
};

/** When focus falls to `<body>` (e.g. a focused cell unmounted), put it back on the cell. */
const useFocusRecovery = <TData extends RowData>(controller: DataGridController<TData>) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the grid container's focusout listener, and the animation frame in which DOM focus goes back to the cell
  React.useEffect(() => {
    const container = controller.dataGridRef.current;
    if (!container) {
      return;
    }
    let frame = 0;
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget || controller.getTable().getEditSession()) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const { focus } = controller.getTable().getSelection();
        const { activeElement } = document;
        if (focus && document.hasFocus() && (!activeElement || activeElement === document.body)) {
          controller.focusCellElement(focus, false);
        }
      });
    };
    container.addEventListener("focusout", onFocusOut);
    return () => {
      cancelAnimationFrame(frame);
      container.removeEventListener("focusout", onFocusOut);
    };
  }, [controller]);
};

interface Watchable<TValue> {
  get: () => TValue;
  subscribe: (listener: (value: TValue) => void) => { unsubscribe: () => void };
}

/** Calls `onClose` each time `isOpen(atom value)` goes from true to false. */
const subscribeToClose = <TValue>(
  atom: Watchable<TValue>,
  isOpen: (value: TValue) => boolean,
  onClose: () => void,
) => {
  let wasOpen = isOpen(atom.get());
  return atom.subscribe((value) => {
    const open = isOpen(value);
    if (wasOpen && !open) {
      onClose();
    }
    wasOpen = open;
  });
};

/** Follows state changes: selection moves focus/scroll; closing an editor or dialog refocuses. */
const useFocusFollowsState = <TData extends RowData>(controller: DataGridController<TData>) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- subscriptions to the table's selection, edit and paste atoms: DOM focus and the grid's scroll follow them
  React.useEffect(() => {
    const table = controller.getTable();
    let previousFocusKey: string | null = null;
    let previousEdgeKey: string | null = null;
    const selectionSubscription = table.atoms.cellSelection.subscribe(() => {
      const ranges = table.atoms.cellSelection.get();
      const focusedCell = getFocusedCellPosition(ranges);
      const edgeCell = getSelectionEdgePosition(ranges);
      const focusKey = getCellPositionKey(focusedCell);
      const edgeKey = getCellPositionKey(edgeCell);
      const isFocusChanged = focusKey !== previousFocusKey;
      const isEdgeChanged = edgeKey !== previousEdgeKey;
      previousFocusKey = focusKey;
      previousEdgeKey = edgeKey;

      if (isFocusChanged && focusedCell) {
        if (controller.dataGridRef.current?.contains(document.activeElement)) {
          controller.focusCellElement(focusedCell);
        }
        return;
      }
      if (
        isEdgeChanged &&
        edgeCell &&
        !table.getCellDragAnchor() &&
        table.getSelection().kind !== "rows"
      ) {
        controller.revealCell(edgeCell, { shouldFocus: false, shouldScroll: true });
      }
    });

    // Editors may live in portals outside the grid, so focus returns to the cell regardless.
    const editingSubscription = subscribeToClose(
      table.atoms.editSession,
      (session) => session !== null,
      () => {
        const { focus } = table.getSelection();
        if (focus) {
          controller.focusCellElement(focus, false);
        }
      },
    );

    let frame = 0;
    const pasteSubscription = subscribeToClose(
      table.atoms.paste,
      (paste) => paste.status !== "idle",
      () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const { focus } = table.getSelection();
          if (focus) {
            controller.focusCellElement(focus);
          }
        });
      },
    );

    return () => {
      cancelAnimationFrame(frame);
      selectionSubscription.unsubscribe();
      editingSubscription.unsubscribe();
      pasteSubscription.unsubscribe();
    };
  }, [controller]);
};

export const useDataGridFocus = <TData extends RowData>(
  controller: DataGridController<TData>,
): void => {
  useFocusOnEnter(controller);
  useFocusRecovery(controller);
  useFocusFollowsState(controller);
};
