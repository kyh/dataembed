"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { flexRender, Subscribe } from "@tanstack/react-table";
import type {
  Cell,
  CellSelectionBounds,
  Column,
  Row,
  RowData,
  Table,
  TableState,
} from "@tanstack/react-table";
import type { VirtualItem } from "@tanstack/react-virtual";
import * as React from "react";

import { cn } from "cn";

import {
  getColumnBorderVisibility,
  getColumnPinningStyle,
  getHasCustomCell,
  getIsDataColumn,
  SELECT_COLUMN_ID,
} from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import {
  getFocusedCellPosition,
  getRowCellSelectionKey,
  getRowHeightValue,
  getWindowedColumns,
} from "../../lib/data-grid-layout";
import type { ColumnWindow, DataGridCellProps, RowHeightValue } from "../../lib/data-grid-types";
import { DataGridCell } from "./data-grid-cell";
import { DataGridCellPreview } from "./data-grid-cell-preview";

const EMPTY_CELL_SELECTION_BOUNDS: CellSelectionBounds[] = [];

interface DataGridRowContextValue {
  adjustLayout: boolean;
  readOnlyColumnIds: Set<string>;
  rowMapRef: React.RefObject<Map<number, HTMLDivElement>>;
  stretchColumns: boolean;
}

export const DataGridRowContext = React.createContext<DataGridRowContextValue | null>(null);

const useDataGridRowContext = (): DataGridRowContextValue => {
  const context = React.use(DataGridRowContext);
  if (!context) {
    throw new Error("`DataGridRow` must be rendered within `DataGrid`");
  }
  return context;
};

interface RowState<TData extends RowData> {
  cellSelectionKey: string;
  editingColumnId: string | null;
  focusedColumnId: string | null;
  isRowSelected: boolean;
  rowHeight: RowHeightValue;
  searchMatchColumns: Set<string> | null;
  activeSearchColumnId: string | null;
  visibleCells: Cell<DataGridFeatures, TData>[];
}

const getHasKeys = (object: Record<string, boolean>) => Object.keys(object).length > 0;

/** Everything a row renders from table state, so rows re-render only when their slice changes. */
const selectRowState = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  state: TableState<DataGridFeatures>,
  row: Row<DataGridFeatures, TData>,
  rowIndex: number,
): RowState<TData> => {
  const rowId = row.id;
  const activeRange = state.cellSelection.at(-1);
  const activeSearchMatch = table.getActiveSearchMatch();
  const isRowSelected = Boolean(state.rowSelection[rowId]);
  const bounds =
    table.options.enableSingleCellSelection || table.getHasCellRangeSelection()
      ? table.getCellSelectionBounds()
      : EMPTY_CELL_SELECTION_BOUNDS;
  const currentRow = table.getRowModel().rows[rowIndex];

  return {
    activeSearchColumnId: activeSearchMatch?.rowId === rowId ? activeSearchMatch.columnId : null,
    cellSelectionKey:
      !isRowSelected && getHasKeys(state.rowSelection)
        ? ""
        : getRowCellSelectionKey(bounds, rowIndex),
    editingColumnId: state.editingCell?.rowId === rowId ? state.editingCell.columnId : null,
    focusedColumnId:
      state.focusedHeaderColumnId === null && activeRange?.anchorRowId === rowId
        ? activeRange.anchorColumnId
        : null,
    isRowSelected,
    rowHeight: state.rowHeight,
    searchMatchColumns: table.getSearchMatchesByRowId().get(rowId) ?? null,
    visibleCells: (currentRow?.id === rowId ? currentRow : row).getVisibleCells(),
  };
};

type DataGridDataCellProps<TData extends RowData> = DataGridCellProps<TData> & {
  isScrolling: boolean;
};

/** Renders the cheap preview while scrolling, the real cell otherwise (and always when active). */
const DataGridDataCell = <TData extends RowData>({
  isScrolling,
  ...props
}: DataGridDataCellProps<TData>) => {
  const rowId = props.cell.row.id;
  const [isPreview, setIsPreview] = React.useState(isScrolling);
  const [previousRowId, setPreviousRowId] = React.useState(rowId);
  if (rowId !== previousRowId) {
    setPreviousRowId(rowId);
    if (isScrolling && !isPreview) {
      setIsPreview(true);
    }
  }
  if (isPreview && !isScrolling) {
    setIsPreview(false);
  }

  if (isPreview && !props.isFocused && !props.isEditing && !getHasCustomCell(props.cell.column)) {
    return (
      <DataGridCellPreview
        cell={props.cell}
        columnIndex={props.columnIndex}
        width={props.width}
        rowHeight={props.rowHeight}
        isSelected={props.isSelected}
        isSearchMatch={props.isSearchMatch}
        isActiveSearchMatch={props.isActiveSearchMatch}
      />
    );
  }
  return <DataGridCell key={rowId} {...props} />;
};

interface DataGridUtilityCellProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  isFocused: boolean;
  isRowSelected: boolean;
}

const DataGridUtilityCellImpl = <TData extends RowData>({
  cell,
  isFocused,
  isRowSelected,
}: DataGridUtilityCellProps<TData>) => {
  const onFocus = React.useCallback(() => {
    const { column, row, table } = cell;
    const ranges = table.atoms.cellSelection.get();
    const focusedCell = getFocusedCellPosition(ranges);
    if (focusedCell?.rowId === row.id && focusedCell.columnId === column.id) {
      return;
    }
    if (!table.getHasRowSelection()) {
      table.setFocusedCell(row.id, column.id);
      return;
    }
    // Keep the selected rows' ranges; only the active (focus) range moves.
    table.setCellSelection([
      ...ranges.slice(0, -1),
      {
        anchorColumnId: column.id,
        anchorRowId: row.id,
        focusColumnId: column.id,
        focusRowId: row.id,
      },
    ]);
  }, [cell]);

  return (
    <div
      data-slot="data-grid-utility-cell"
      data-row-id={cell.row.id}
      data-column-id={cell.column.id}
      data-focused={isFocused ? "" : undefined}
      tabIndex={-1}
      onFocus={onFocus}
      className={cn("size-full px-3 py-1.5 outline-none", {
        "bg-primary/10": isRowSelected,
        "ring-1 ring-ring ring-inset": isFocused,
      })}
    >
      {flexRender(cell.column.columnDef.cell, cell.getContext())}
    </div>
  );
};

// SAFETY: React.memo erases the generic parameter; the memoized component renders exactly
// DataGridUtilityCellImpl, so restoring its generic signature is sound.
const DataGridUtilityCell = React.memo(DataGridUtilityCellImpl) as typeof DataGridUtilityCellImpl;

interface DataGridRowContentProps<TData extends RowData> {
  columnWindow: ColumnWindow | null;
  isScrolling: boolean;
  rowState: RowState<TData>;
  virtualItem: VirtualItem;
}

const DataGridRowContent = <TData extends RowData>({
  columnWindow,
  isScrolling,
  rowState,
  virtualItem,
}: DataGridRowContentProps<TData>) => {
  const { adjustLayout, readOnlyColumnIds, rowMapRef, stretchColumns } = useDataGridRowContext();
  const rowIndex = virtualItem.index;
  const {
    activeSearchColumnId,
    cellSelectionKey,
    editingColumnId,
    focusedColumnId,
    isRowSelected,
    rowHeight,
    searchMatchColumns,
    visibleCells,
  } = rowState;

  const registerRow = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (node) {
        rowMapRef.current.set(rowIndex, node);
      } else {
        rowMapRef.current.delete(rowIndex);
      }
    },
    [rowIndex, rowMapRef],
  );

  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 2}
      aria-selected={isRowSelected}
      data-index={rowIndex}
      data-slot="data-grid-row"
      data-selected={isRowSelected ? "" : undefined}
      tabIndex={-1}
      ref={registerRow}
      className="absolute flex w-full border-b"
      style={{
        height: `${getRowHeightValue(rowHeight)}px`,
        ...(adjustLayout
          ? { top: `${virtualItem.start}px` }
          : { transform: `translateY(${virtualItem.start}px)` }),
      }}
    >
      {getWindowedColumns(visibleCells, columnWindow).map((entry) => {
        if (entry.type === "spacer") {
          return (
            <div
              key={entry.key}
              aria-hidden="true"
              className="shrink-0"
              style={{ width: entry.size }}
            />
          );
        }
        const { colIndex, item: cell } = entry;
        const columnId = cell.column.id;
        const isFocused = focusedColumnId === columnId;
        const isUtilityCell = !getIsDataColumn(cell.column);
        const { showEndBorder, showStartBorder } = getColumnBorderVisibility(
          cell.column,
          visibleCells[colIndex + 1]?.column,
        );
        const isSelectColumn = columnId === SELECT_COLUMN_ID;

        return (
          <div
            key={columnId}
            role={isUtilityCell ? "gridcell" : "none"}
            aria-colindex={isUtilityCell ? colIndex + 1 : undefined}
            data-slot="data-grid-cell"
            data-column-id={columnId}
            data-highlighted={isFocused ? "" : undefined}
            tabIndex={isUtilityCell ? -1 : undefined}
            className={cn({
              "border-e": showEndBorder && !isSelectColumn,
              "border-s": showStartBorder && !isSelectColumn,
              grow: stretchColumns && !isSelectColumn,
            })}
            style={{
              ...getColumnPinningStyle(cell.column),
              width: `calc(var(--col-${columnId}-size) * 1px)`,
            }}
          >
            {isUtilityCell ? (
              <DataGridUtilityCell
                cell={cell}
                isFocused={isFocused}
                isRowSelected={isRowSelected}
              />
            ) : (
              <DataGridDataCell
                cell={cell}
                columnIndex={colIndex}
                width={cell.column.getSize()}
                rowHeight={rowHeight}
                isFocused={isFocused}
                isEditing={editingColumnId === columnId}
                isSelected={cellSelectionKey !== "" && cell.getIsSelected()}
                isSearchMatch={searchMatchColumns?.has(columnId) ?? false}
                isActiveSearchMatch={activeSearchColumnId === columnId}
                readOnly={readOnlyColumnIds.has(columnId)}
                isScrolling={isScrolling}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

interface DataGridRowProps<TData extends RowData> {
  columnWindow: ColumnWindow | null;
  isScrolling: boolean;
  /** Changes when the leaf columns change, so memoized rows re-render with new columns. */
  leafColumns: Column<DataGridFeatures, TData>[];
  row: Row<DataGridFeatures, TData>;
  virtualItem: VirtualItem;
}

const DataGridRowImpl = <TData extends RowData>({
  columnWindow,
  isScrolling,
  row,
  virtualItem,
}: DataGridRowProps<TData>) => {
  const { table } = row;
  const rowIndex = virtualItem.index;
  return (
    <Subscribe
      source={table.store}
      selector={(state) => selectRowState(table, state, row, rowIndex)}
    >
      {(rowState) => (
        <DataGridRowContent
          columnWindow={columnWindow}
          isScrolling={isScrolling}
          rowState={rowState}
          virtualItem={virtualItem}
        />
      )}
    </Subscribe>
  );
};

const getIsSameRow = <TData extends RowData>(
  previous: DataGridRowProps<TData>,
  next: DataGridRowProps<TData>,
) =>
  previous.row.id === next.row.id &&
  previous.row.original === next.row.original &&
  previous.leafColumns === next.leafColumns &&
  previous.virtualItem.index === next.virtualItem.index &&
  previous.virtualItem.start === next.virtualItem.start &&
  previous.columnWindow === next.columnWindow &&
  previous.isScrolling === next.isScrolling;

// SAFETY: React.memo erases the generic parameter; the memoized component renders exactly
// DataGridRowImpl, so restoring its generic signature is sound.
export const DataGridRow = React.memo(DataGridRowImpl, getIsSameRow) as typeof DataGridRowImpl;
