import { NOOP } from "@base-ui/utils/empty";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getDataColumnIds } from "../lib/data-grid-columns.ts";
import {
  getCellKey,
  getFocusedCellPosition,
  getSelectionEdgePosition,
} from "../lib/data-grid-layout.ts";
import type { CellPosition } from "../lib/data-grid-types.ts";
import type { DataGridController } from "./data-grid-controller.ts";

const getCellPositionKey = (cell: CellPosition | null) =>
  cell ? getCellKey(cell.rowId, cell.columnId) : null;

const getFirstVisibleRowIndex = <TData extends RowData>(
  controller: DataGridController<TData>,
  rowCount: number,
  rowSize: number,
) => {
  const scrollTop = controller.dataGridRef.current?.scrollTop ?? 0;

  return Math.max(0, Math.min(rowCount - 1, Math.ceil((scrollTop - 1) / rowSize)));
};

const useFocusOnEnter = <TData extends RowData>(controller: DataGridController<TData>) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the grid container's focus and pointer listeners
  React.useEffect(() => {
    const container = controller.dataGridRef.current;

    if (!container) {
      return NOOP;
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

      if (
        firstColumnId !== undefined &&
        firstColumnId !== "" &&
        firstVisibleRowId !== undefined &&
        firstVisibleRowId !== ""
      ) {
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

const useFocusRecovery = <TData extends RowData>(controller: DataGridController<TData>) => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the grid container's focusout listener, and the animation frame in which DOM focus goes back to the cell
  React.useEffect(() => {
    const container = controller.dataGridRef.current;

    if (!container) {
      return NOOP;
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
        if (controller.dataGridRef.current?.contains(document.activeElement) === true) {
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

export const useDataGridFocus = <TData extends RowData>(controller: DataGridController<TData>) => {
  useFocusOnEnter(controller);
  useFocusRecovery(controller);
  useFocusFollowsState(controller);
};
