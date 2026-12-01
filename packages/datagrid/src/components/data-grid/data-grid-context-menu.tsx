"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { CopyIcon, EraserIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import type { DataGridFeatures } from "../../lib/data-grid-features.ts";
import { getSelectionTargetRows } from "../../lib/data-grid-selection.ts";
import type { CellPosition, ContextMenuState } from "../../lib/data-grid-types.ts";

/** What the menu opened on: its cell, and the rows its commands act on. */
export interface ContextMenuTarget {
  cell: CellPosition | null;
  rowIds: readonly string[];
}

/** Items after the grid's own; each `DropdownMenuItem` closes the menu once clicked. */
export type ContextMenuItemsRenderer = (target: ContextMenuTarget) => React.ReactNode;

interface DataGridContextMenuProps<TData extends RowData> {
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  renderItems?: ContextMenuItemsRenderer;
  table: Table<DataGridFeatures, TData>;
}

const ContextMenu = <TData extends RowData>({
  contextMenu,
  dataGridRef,
  renderItems,
  table,
}: DataGridContextMenuProps<TData> & { contextMenu: NonNullable<ContextMenuState> }) => {
  const readOnly = table.getIsReadOnly();

  const triggerStyle = React.useMemo<React.CSSProperties>(
    () => ({
      border: "none",
      height: 1,
      left: contextMenu.x,
      opacity: 0,
      padding: 0,
      pointerEvents: "none",
      position: "fixed",
      top: contextMenu.y,
      width: 1,
    }),
    [contextMenu.x, contextMenu.y],
  );

  const onFinalFocus = React.useCallback(() => {
    const focusedCell = table.getFocusedCell();

    if (focusedCell) {
      table.options.onCellFocus?.({ columnId: focusedCell.column.id, rowId: focusedCell.row.id });
    } else {
      dataGridRef.current?.focus();
    }

    return false;
  }, [dataGridRef, table]);

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        table.closeContextMenu();
      }
    },
    [table],
  );

  const onCopy = React.useCallback(() => {
    void table.copySelectedCells();
  }, [table]);

  const onCut = React.useCallback(() => {
    void table.cutSelectedCells();
  }, [table]);

  const onClear = React.useCallback(() => {
    table.clearSelectedCells();
  }, [table]);

  const onDelete = React.useCallback(() => {
    void table.deleteRows(getSelectionTargetRows(table));
  }, [table]);

  return (
    <DropdownMenu open onOpenChange={onOpenChange}>
      <DropdownMenuTrigger style={triggerStyle} />
      <DropdownMenuContent align="start" className="w-56" finalFocus={onFinalFocus}>
        <DropdownMenuItem onClick={onCopy}>
          <CopyIcon />
          Copy
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onCut} disabled={readOnly}>
          <ScissorsIcon />
          Cut
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onClear} disabled={readOnly}>
          <EraserIcon />
          Clear
        </DropdownMenuItem>
        {renderItems?.({
          cell: contextMenu.cell,
          rowIds: getSelectionTargetRows(table),
        })}
        {table.getCanDeleteRows() && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2Icon />
              Delete rows
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** Right-click (or Shift+F10) menu on cells: copy, cut, clear, the app's items, delete rows. */
export const DataGridContextMenu = <TData extends RowData>(
  props: DataGridContextMenuProps<TData>,
) => (
  <Subscribe source={props.table.atoms.contextMenu}>
    {(contextMenu) => (contextMenu ? <ContextMenu {...props} contextMenu={contextMenu} /> : null)}
  </Subscribe>
);
