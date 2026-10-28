"use client";

import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { CopyIcon, EraserIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import * as React from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { ContextMenuState } from "../../lib/data-grid-types";
import { pluralize } from "../../lib/data-grid-values";

interface DataGridContextMenuProps<TData extends RowData> {
  dataGridRef: React.RefObject<HTMLDivElement | null>;
  table: Table<DataGridFeatures, TData>;
}

const ContextMenu = <TData extends RowData>({
  contextMenu,
  dataGridRef,
  table,
}: DataGridContextMenuProps<TData> & { contextMenu: ContextMenuState }) => {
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
    const cells = table.getSelectedCells();
    if (cells.length > 0) {
      table.clearCells(cells);
      table.notify({ message: `${pluralize(cells.length, "cell")} cleared`, variant: "success" });
    }
  }, [table]);

  // `onRowsDelete` owns confirming and reporting the delete (it may only open a dialog).
  const onDelete = React.useCallback(() => {
    void table.deleteRows([...new Set(table.getSelectedCells().map((cell) => cell.rowId))]);
  }, [table]);

  return (
    <DropdownMenu open={contextMenu.open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger style={triggerStyle} />
      <DropdownMenuContent
        data-grid-popover=""
        align="start"
        className="w-48"
        finalFocus={onFinalFocus}
      >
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

/** Right-click (or Shift+F10) menu on cells: copy, cut, clear, delete rows. */
export const DataGridContextMenu = <TData extends RowData>(
  props: DataGridContextMenuProps<TData>,
) => (
  <Subscribe source={props.table.atoms.contextMenu}>
    {(contextMenu) =>
      contextMenu.open ? <ContextMenu {...props} contextMenu={contextMenu} /> : null
    }
  </Subscribe>
);
