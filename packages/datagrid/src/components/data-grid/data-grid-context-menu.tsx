"use client";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { ColumnDef, TableMeta, RowData } from "@tanstack/react-table";
import { CopyIcon, EraserIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useAsRef } from "../../hooks/use-as-ref";
import { parseCellKey } from "../../lib/data-grid";
import type { CellUpdate, CellValue, ContextMenuState } from "../../lib/data-grid-types";

interface DataGridContextMenuProps<TData extends RowData> {
  tableMeta: TableMeta<DataGridFeatures, TData>;
  columns: readonly ColumnDef<DataGridFeatures, TData>[];
  contextMenu: ContextMenuState;
}

interface ContextMenuProps<TData extends RowData>
  extends
    Pick<
      TableMeta<DataGridFeatures, TData>,
      | "dataGridRef"
      | "onContextMenuOpenChange"
      | "selectionState"
      | "onDataUpdate"
      | "onRowsDelete"
      | "onCellsCopy"
      | "onCellsCut"
      | "readOnly"
    >,
    Required<Pick<TableMeta<DataGridFeatures, TData>, "contextMenu">> {
  tableMeta: TableMeta<DataGridFeatures, TData>;
  columns: readonly ColumnDef<DataGridFeatures, TData>[];
}

const ContextMenuImpl = <TData extends RowData>({
  tableMeta,
  columns,
  dataGridRef,
  contextMenu,
  onContextMenuOpenChange,
  selectionState,
  onDataUpdate,
  onRowsDelete,
  onCellsCopy,
  onCellsCut,
}: ContextMenuProps<TData>) => {
  const propsRef = useAsRef({
    columns,
    dataGridRef,
    onCellsCopy,
    onCellsCut,
    onDataUpdate,
    onRowsDelete,
    selectionState,
  });

  const triggerStyle = React.useMemo<React.CSSProperties>(
    () => ({
      background: "transparent",
      border: "none",
      height: "1px",
      left: `${contextMenu.x}px`,
      margin: 0,
      opacity: 0,
      padding: 0,
      pointerEvents: "none",
      position: "fixed",
      top: `${contextMenu.y}px`,
      width: "1px",
    }),
    [contextMenu.x, contextMenu.y],
  );

  const onFinalFocus = React.useCallback(() => {
    propsRef.current.dataGridRef?.current?.focus();
  }, [propsRef]);

  const onCopy = React.useCallback(() => {
    propsRef.current.onCellsCopy?.();
  }, [propsRef]);

  const onCut = React.useCallback(() => {
    propsRef.current.onCellsCut?.();
  }, [propsRef]);

  const onClear = React.useCallback(() => {
    const { current } = propsRef;

    if (!current.selectionState?.selectedCells || current.selectionState.selectedCells.size === 0) {
      return;
    }

    const updates: CellUpdate[] = [];

    for (const cellKey of current.selectionState.selectedCells) {
      const { rowIndex, columnId } = parseCellKey(cellKey);

      // Get column from columns array
      const column = current.columns.find((col) => {
        if (col.id) {
          return col.id === columnId;
        }
        if ("accessorKey" in col) {
          return col.accessorKey === columnId;
        }
        return false;
      });
      const cellVariant = column?.meta?.cell?.variant;

      let emptyValue: CellValue = "";
      if (cellVariant === "multi-select" || cellVariant === "file") {
        emptyValue = [];
      } else if (cellVariant === "number" || cellVariant === "date") {
        emptyValue = null;
      } else if (cellVariant === "checkbox") {
        emptyValue = false;
      }

      updates.push({ columnId, rowIndex, value: emptyValue });
    }

    current.onDataUpdate?.(updates);

    toast.success(`${updates.length} cell${updates.length === 1 ? "" : "s"} cleared`);
  }, [propsRef]);

  const onDelete = React.useCallback(async () => {
    const { current } = propsRef;

    if (!current.selectionState?.selectedCells || current.selectionState.selectedCells.size === 0) {
      return;
    }

    const rowIndices = new Set<number>();
    for (const cellKey of current.selectionState.selectedCells) {
      const { rowIndex } = parseCellKey(cellKey);
      rowIndices.add(rowIndex);
    }

    const rowIndicesArray = [...rowIndices].toSorted((a, b) => a - b);
    const rowCount = rowIndicesArray.length;

    await current.onRowsDelete?.(rowIndicesArray);

    toast.success(`${rowCount} row${rowCount === 1 ? "" : "s"} deleted`);
  }, [propsRef]);

  return (
    <DropdownMenu open={contextMenu.open} onOpenChange={onContextMenuOpenChange}>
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
        <DropdownMenuItem onClick={onCut} disabled={tableMeta?.readOnly}>
          <ScissorsIcon />
          Cut
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onClear} disabled={tableMeta?.readOnly}>
          <EraserIcon />
          Clear
        </DropdownMenuItem>
        {onRowsDelete && (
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

// SAFETY: React.memo erases the generic signature; the memoized component
// renders ContextMenuImpl unchanged, so its call signature is ContextMenuImpl's.
const ContextMenu = React.memo(ContextMenuImpl, (prev, next) => {
  if (prev.contextMenu.open !== next.contextMenu.open) {
    return false;
  }
  if (!next.contextMenu.open) {
    return true;
  }
  if (prev.contextMenu.x !== next.contextMenu.x) {
    return false;
  }
  if (prev.contextMenu.y !== next.contextMenu.y) {
    return false;
  }

  const prevSize = prev.selectionState?.selectedCells?.size ?? 0;
  const nextSize = next.selectionState?.selectedCells?.size ?? 0;
  if (prevSize !== nextSize) {
    return false;
  }

  return true;
}) as typeof ContextMenuImpl;

export const DataGridContextMenu = <TData extends RowData>({
  tableMeta,
  columns,
  contextMenu,
}: DataGridContextMenuProps<TData>) => {
  const onContextMenuOpenChange = tableMeta?.onContextMenuOpenChange;
  const selectionState = tableMeta?.selectionState;
  const dataGridRef = tableMeta?.dataGridRef;
  const onDataUpdate = tableMeta?.onDataUpdate;
  const onRowsDelete = tableMeta?.onRowsDelete;
  const onCellsCopy = tableMeta?.onCellsCopy;
  const onCellsCut = tableMeta?.onCellsCut;

  if (!contextMenu.open) {
    return null;
  }

  return (
    <ContextMenu
      tableMeta={tableMeta}
      columns={columns}
      dataGridRef={dataGridRef}
      contextMenu={contextMenu}
      onContextMenuOpenChange={onContextMenuOpenChange}
      selectionState={selectionState}
      onDataUpdate={onDataUpdate}
      onRowsDelete={onRowsDelete}
      onCellsCopy={onCellsCopy}
      onCellsCut={onCellsCut}
    />
  );
};
