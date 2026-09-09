"use client";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type {
  ColumnDef,
  ColumnPinningState,
  ColumnVisibilityState,
  Row,
  RowData,
  TableMeta,
} from "@tanstack/react-table";
import type { VirtualItem } from "@tanstack/react-virtual";
import * as React from "react";
import { DataGridCell } from "./data-grid-cell";
import { useComposedRefs } from "../ui/utils";
import {
  flexRender,
  getCellKey,
  getColumnBorderVisibility,
  getColumnPinningStyle,
  getRowHeightValue,
  isColumnDefRenderer,
} from "../../lib/data-grid";
import { cn } from "cn";
import type { CellPosition, Direction, RowHeightValue } from "../../lib/data-grid-types";

interface DataGridRowProps<TData extends RowData> extends React.ComponentProps<"div"> {
  row: Row<DataGridFeatures, TData>;
  tableMeta: TableMeta<DataGridFeatures, TData>;
  virtualItem: VirtualItem;
  measureElement: (node: Element | null) => void;
  rowMapRef: React.RefObject<Map<number, HTMLDivElement>>;
  rowHeight: RowHeightValue;
  columns: readonly ColumnDef<DataGridFeatures, TData>[];
  columnVisibility: ColumnVisibilityState;
  columnPinning: ColumnPinningState;
  focusedCell: CellPosition | null;
  editingCell: CellPosition | null;
  cellSelectionKeys: Set<string>;
  searchMatchColumns: Set<string> | null;
  activeSearchMatch: CellPosition | null;
  dir: Direction;
  readOnly: boolean;
  stretchColumns: boolean;
  adjustLayout: boolean;
  generatingCells: Set<string>;
}

const REFERENCE_COMPARED_PROPS = [
  "cellSelectionKeys",
  "columnVisibility",
  "rowHeight",
  "columnPinning",
  "readOnly",
  "searchMatchColumns",
  "adjustLayout",
  "dir",
  "stretchColumns",
  "generatingCells",
  "columns",
] as const satisfies readonly (keyof DataGridRowProps<RowData>)[];

/**
 * Whether a cell position (focused / editing) moved into, out of, or within
 * this row between renders.
 */
const hasCellPositionChanged = (
  prevCell: CellPosition | null,
  nextCell: CellPosition | null,
  prevRowIndex: number,
  nextRowIndex: number,
): boolean => {
  const prevInRow = prevCell?.rowIndex === prevRowIndex;
  const nextInRow = nextCell?.rowIndex === nextRowIndex;

  if (prevInRow !== nextInRow) {
    return true;
  }

  return nextInRow && prevInRow && prevCell?.columnId !== nextCell?.columnId;
};

/* oxlint-disable jsx-a11y/prefer-tag-over-role -- div-based virtualized ARIA grid: rows are absolutely positioned by the virtualizer, which table elements don't allow */
const DataGridRowImpl = <TData extends RowData>({
  row,
  tableMeta,
  virtualItem,
  measureElement,
  rowMapRef,
  rowHeight,
  columns: _columns,
  columnVisibility: _columnVisibility,
  columnPinning: _columnPinning,
  focusedCell,
  editingCell,
  cellSelectionKeys,
  searchMatchColumns,
  activeSearchMatch,
  dir,
  readOnly,
  stretchColumns,
  adjustLayout,
  generatingCells,
  className,
  style,
  ref,
  ...props
}: DataGridRowProps<TData>) => {
  const virtualRowIndex = virtualItem.index;

  const onRowChange = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (node) {
        measureElement(node);
        rowMapRef.current?.set(virtualRowIndex, node);
      } else {
        rowMapRef.current?.delete(virtualRowIndex);
      }
    },
    [virtualRowIndex, measureElement, rowMapRef],
  );

  const rowRef = useComposedRefs(ref, onRowChange);

  const isRowSelected = row.getIsSelected();

  const visibleCells = row.getVisibleCells();

  return (
    <div
      key={row.id}
      role="row"
      aria-rowindex={virtualRowIndex + 2}
      aria-selected={isRowSelected}
      data-index={virtualRowIndex}
      data-slot="grid-row"
      tabIndex={-1}
      {...props}
      ref={rowRef}
      className={cn(
        "absolute flex w-full border-b",
        !adjustLayout && "will-change-transform",
        className,
      )}
      style={{
        height: `${getRowHeightValue(rowHeight)}px`,
        ...(adjustLayout
          ? { top: `${virtualItem.start}px` }
          : { transform: `translateY(${virtualItem.start}px)` }),
        ...style,
      }}
    >
      {visibleCells.map((cell, colIndex) => {
        const columnId = cell.column.id;

        const isCellFocused =
          focusedCell?.rowIndex === virtualRowIndex && focusedCell?.columnId === columnId;
        const isCellEditing =
          editingCell?.rowIndex === virtualRowIndex && editingCell?.columnId === columnId;
        const isCellSelected =
          cellSelectionKeys?.has(getCellKey(virtualRowIndex, columnId)) ?? false;

        const isSearchMatch = searchMatchColumns?.has(columnId) ?? false;
        const isActiveSearchMatch = activeSearchMatch?.columnId === columnId;
        // Pending cells are keyed by row id so they survive sorting/filtering.
        const isGenerating = generatingCells.has(getCellKey(row.id, columnId));

        const nextCell = visibleCells[colIndex + 1];
        const isLastColumn = colIndex === visibleCells.length - 1;
        const { showEndBorder, showStartBorder } = getColumnBorderVisibility({
          column: cell.column,
          isLastColumn,
          nextColumn: nextCell?.column,
        });

        return (
          <div
            key={cell.id}
            role="gridcell"
            aria-colindex={colIndex + 1}
            data-highlighted={isCellFocused ? "" : undefined}
            data-slot="grid-cell"
            tabIndex={-1}
            className={cn({
              "border-e": showEndBorder && columnId !== "select",
              "border-s": showStartBorder && columnId !== "select",
              grow: stretchColumns && columnId !== "select",
            })}
            style={{
              ...getColumnPinningStyle({ column: cell.column, dir }),
              width: `calc(var(--col-${columnId}-size) * 1px)`,
            }}
          >
            {isColumnDefRenderer(cell.column.columnDef.header) ? (
              <div
                className={cn("size-full px-3 py-1.5", {
                  "bg-primary/10": isRowSelected,
                })}
              >
                {flexRender(cell.column.columnDef.cell, cell.getContext())}
              </div>
            ) : (
              <DataGridCell
                cell={cell}
                tableMeta={tableMeta}
                rowIndex={virtualRowIndex}
                columnId={columnId}
                rowHeight={rowHeight}
                isFocused={isCellFocused}
                isEditing={isCellEditing}
                isSelected={isCellSelected}
                isSearchMatch={isSearchMatch}
                isActiveSearchMatch={isActiveSearchMatch}
                isGenerating={isGenerating}
                readOnly={readOnly}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};
/* oxlint-enable jsx-a11y/prefer-tag-over-role */

export const DataGridRow =
  // SAFETY: React.memo erases the generic signature; the memoized component
  // renders DataGridRowImpl unchanged, so its call signature is DataGridRowImpl's.
  React.memo(DataGridRowImpl, (prev, next) => {
    const prevRowIndex = prev.virtualItem.index;
    const nextRowIndex = next.virtualItem.index;

    // Re-render if row identity changed
    if (prev.row.id !== next.row.id) {
      return false;
    }

    // Re-render if row data (original) reference changed
    if (prev.row.original !== next.row.original) {
      return false;
    }

    // Re-render if virtual position changed (handles transform updates)
    if (prev.virtualItem.start !== next.virtualItem.start) {
      return false;
    }

    if (hasCellPositionChanged(prev.focusedCell, next.focusedCell, prevRowIndex, nextRowIndex)) {
      return false;
    }

    if (hasCellPositionChanged(prev.editingCell, next.editingCell, prevRowIndex, nextRowIndex)) {
      return false;
    }

    // Re-render if active search match changed for this row
    if (prev.activeSearchMatch?.columnId !== next.activeSearchMatch?.columnId) {
      return false;
    }

    // cellSelectionKeys / searchMatchColumns are stable per-row Sets, so a
    // reference change means this row's contents changed.
    if (REFERENCE_COMPARED_PROPS.some((key) => prev[key] !== next[key])) {
      return false;
    }

    // Skip re-render - props are equal
    return true;
  }) as typeof DataGridRowImpl;
