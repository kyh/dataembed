import { useIsoLayoutEffect } from "@base-ui/utils/useIsoLayoutEffect";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import {
  getCellKey,
  getFocusedCellPosition,
  getSelectionEdgePosition,
} from "../lib/data-grid-layout";
import type { CellPosition } from "../lib/data-grid-types";
import type { DataGridController } from "./data-grid-controller";

/**
 * Keeps DOM focus in step with grid state: the focused cell gets real focus (so screen readers
 * and the keyboard handlers follow it), focus comes back to it after editors, search and the
 * paste dialog close, and tabbing into the grid lands on the first visible cell.
 */

const getCellPositionKey = (cell: CellPosition | null) =>
  cell ? getCellKey(cell.rowId, cell.columnId) : null;

/** Index of the first row whose top edge is inside the viewport (below the sticky header). */
const getFirstVisibleRowIndex = <TData extends RowData>(controller: DataGridController<TData>) => {
  const container = controller.dataGridRef.current;
  if (!container) {
    return 0;
  }
  const viewportTop =
    container.getBoundingClientRect().top +
    (controller.headerRef.current?.getBoundingClientRect().height ?? 0);
  let firstRowIndex: number | null = null;
  for (const [rowIndex, rowElement] of controller.rowMapRef.current) {
    if (
      rowElement.getBoundingClientRect().top >= viewportTop - 1 &&
      (firstRowIndex === null || rowIndex < firstRowIndex)
    ) {
      firstRowIndex = rowIndex;
    }
  }
  return firstRowIndex ?? 0;
};

/** Keyboard focus entering the grid container moves on to the focused (or first) cell. */
const useFocusOnEnter = <TData extends RowData>(controller: DataGridController<TData>) => {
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
      const table = controller.tableRef.current;
      if (
        wasPointerFocus ||
        !table ||
        !(relatedTarget instanceof Node) ||
        container.contains(relatedTarget) ||
        table.getEditingCell() ||
        table.getSearchOpen()
      ) {
        return;
      }
      const focusedCell = controller.getFocusedCell();
      if (focusedCell) {
        controller.focusCellElement(focusedCell);
        return;
      }
      const [firstColumnId] = controller.getNavigableColumnIds();
      const firstVisibleRowId = table.getRowModel().rows[getFirstVisibleRowIndex(controller)]?.id;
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

/** Tracks which header cell holds focus, so cells don't steal focus back from the header. */
const useFocusedHeaderTracking = <TData extends RowData>(controller: DataGridController<TData>) => {
  React.useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const { target } = event;
      const table = controller.tableRef.current;
      if (
        !table ||
        !(target instanceof Element) ||
        !controller.dataGridRef.current?.contains(target)
      ) {
        return;
      }
      const columnId =
        target.closest<HTMLElement>('[data-slot="data-grid-header-cell"]')?.dataset.columnId ??
        null;
      if (table.getFocusedHeaderColumnId() !== columnId) {
        table.setFocusedHeaderColumnId(columnId);
      }
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [controller]);
};

/** When focus falls to `<body>` (e.g. a focused cell unmounted), put it back on the cell. */
const useFocusRecovery = <TData extends RowData>(controller: DataGridController<TData>) => {
  React.useEffect(() => {
    const container = controller.dataGridRef.current;
    if (!container) {
      return;
    }
    let frame = 0;
    const onFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget || controller.tableRef.current?.getEditingCell()) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focusedCell = controller.getFocusedCell();
        const { activeElement } = document;
        if (
          focusedCell &&
          document.hasFocus() &&
          (!activeElement || activeElement === document.body)
        ) {
          controller.focusCellElement(focusedCell, false);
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

/** Follows state changes: selection moves focus/scroll; closing editors and search refocuses. */
const useFocusFollowsState = <TData extends RowData>(controller: DataGridController<TData>) => {
  React.useEffect(() => {
    const table = controller.tableRef.current;
    if (!table) {
      return;
    }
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
        if (table.getSearchOpen()) {
          controller.revealCell(focusedCell, { shouldFocus: false, shouldScroll: true });
        } else if (
          table.getFocusedHeaderColumnId() === null &&
          controller.dataGridRef.current?.contains(document.activeElement)
        ) {
          controller.focusCellElement(focusedCell);
        }
        return;
      }
      if (isEdgeChanged && edgeCell && !table.getCellDragAnchor() && !table.getHasRowSelection()) {
        controller.revealCell(edgeCell, { shouldFocus: false, shouldScroll: true });
      }
    });

    let wasEditing = table.atoms.editingCell.get() !== null;
    const editingSubscription = table.atoms.editingCell.subscribe(() => {
      const isEditing = table.atoms.editingCell.get() !== null;
      const stoppedEditing = wasEditing && !isEditing;
      wasEditing = isEditing;
      // Editors may live in portals outside the grid, so focus returns to the cell regardless.
      const focusedCell = stoppedEditing ? controller.getFocusedCell() : null;
      if (focusedCell) {
        controller.focusCellElement(focusedCell, false);
      }
    });

    let wasSearchOpen = table.atoms.searchOpen.get();
    const searchSubscription = table.atoms.searchOpen.subscribe(() => {
      const isSearchOpen = table.atoms.searchOpen.get();
      const closedSearch = wasSearchOpen && !isSearchOpen;
      wasSearchOpen = isSearchOpen;
      if (!closedSearch) {
        return;
      }
      const focusedCell = controller.getFocusedCell();
      if (focusedCell) {
        controller.focusCellElement(focusedCell);
      } else {
        controller.dataGridRef.current?.focus();
      }
    });

    let wasPasteDialogOpen = table.atoms.pasteDialog.get().open;
    let frame = 0;
    const pasteDialogSubscription = table.atoms.pasteDialog.subscribe(() => {
      const isOpen = table.atoms.pasteDialog.get().open;
      const closedDialog = wasPasteDialogOpen && !isOpen;
      wasPasteDialogOpen = isOpen;
      if (!closedDialog) {
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const focusedCell = controller.getFocusedCell();
        if (focusedCell) {
          controller.focusCellElement(focusedCell);
        }
      });
    });

    return () => {
      cancelAnimationFrame(frame);
      selectionSubscription.unsubscribe();
      editingSubscription.unsubscribe();
      searchSubscription.unsubscribe();
      pasteDialogSubscription.unsubscribe();
    };
  }, [controller]);
};

/** Finishes a focus request whose cell was not rendered yet (virtualized) once it mounts. */
const usePendingFocus = <TData extends RowData>(controller: DataGridController<TData>) => {
  useIsoLayoutEffect(() => {
    const pending = controller.getPendingFocus();
    if (!pending) {
      return;
    }
    const focusedCell = controller.getFocusedCell();
    const isStale =
      focusedCell?.rowId !== pending.cell.rowId ||
      focusedCell.columnId !== pending.cell.columnId ||
      Boolean(controller.tableRef.current?.getEditingCell()) ||
      !controller.dataGridRef.current?.contains(document.activeElement);
    if (
      isStale ||
      controller.revealCell(pending.cell, { shouldFocus: true, shouldScroll: pending.shouldScroll })
    ) {
      controller.clearPendingFocus();
    }
  });
};

/** Focuses the first cell (or `autoFocus`'s cell) once rows are available. */
const useAutoFocus = <TData extends RowData>(
  controller: DataGridController<TData>,
  autoFocus: boolean | Partial<CellPosition> | undefined,
  rowCount: number,
) => {
  const hasRows = rowCount > 0;
  const autoFocusRowId = autoFocus === true || !autoFocus ? undefined : autoFocus.rowId;
  const autoFocusColumnId = autoFocus === true || !autoFocus ? undefined : autoFocus.columnId;

  React.useEffect(() => {
    if (!autoFocus || !hasRows || controller.getFocusedCell()) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const rowId = autoFocusRowId ?? controller.getRowIdAt(0);
      const columnId = autoFocusColumnId ?? controller.getNavigableColumnIds()[0];
      if (rowId && columnId) {
        controller.focusCell(rowId, columnId);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, autoFocusColumnId, autoFocusRowId, controller, hasRows]);
};

/** Wires all focus behavior; `rowCount` is the number of loaded rows (for `autoFocus`). */
export const useDataGridFocus = <TData extends RowData>(
  controller: DataGridController<TData>,
  autoFocus: boolean | Partial<CellPosition> | undefined,
  rowCount: number,
): void => {
  useFocusOnEnter(controller);
  useFocusedHeaderTracking(controller);
  useFocusRecovery(controller);
  useFocusFollowsState(controller);
  usePendingFocus(controller);
  useAutoFocus(controller, autoFocus, rowCount);
};
