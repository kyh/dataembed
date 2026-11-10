import type {
  CellContext,
  Column,
  HeaderContext,
  Row,
  RowData,
  Table,
} from "@tanstack/react-table";
import type * as React from "react";

import type { DataGridFeatures } from "./data-grid-features";
import { swapItems } from "./data-grid-layout";
import type { CellValue } from "./data-grid-types";
import { getTextCellValue } from "./data-grid-values";

/** The row-selection column's id (a utility column: no data, not a cell, not reorderable). */
export const SELECT_COLUMN_ID = "select";

type GridColumn<TData extends RowData> = Column<DataGridFeatures, TData>;

/** The default `columnDef.cell`: the value as text. Its identity marks a column as non-custom. */
export const renderDefaultCell = <TData extends RowData>(
  context: CellContext<DataGridFeatures, TData>,
): string => getTextCellValue(context.getValue<CellValue>());

const isTextHeader = <TTemplate>(header: TTemplate | string): header is string =>
  typeof header === "string";

export const getColumnLabel = <TData extends RowData>(column: GridColumn<TData>): string => {
  const { header, meta } = column.columnDef;
  if (meta?.label) {
    return meta.label;
  }
  return isTextHeader(header) ? header : column.id;
};

/** A column's resize bounds; the table's default column def is already merged into its def. */
export const getColumnSizeBounds = <TData extends RowData>(column: GridColumn<TData>) => ({
  max: column.columnDef.maxSize ?? Number.POSITIVE_INFINITY,
  min: column.columnDef.minSize ?? 0,
});

/** The default `columnDef.header`: the column label. Its identity marks a non-custom header. */
export const renderDefaultHeader = <TData extends RowData>(
  context: HeaderContext<DataGridFeatures, TData>,
): string => getColumnLabel(context.column);

/** A custom cell renders through `columnDef.cell` and has no core variant. */
export const getHasCustomCell = <TData extends RowData>(column: GridColumn<TData>): boolean => {
  const { cell, meta } = column.columnDef;
  return !meta?.cell?.variant && cell !== undefined && cell !== renderDefaultCell;
};

/** Data columns take part in cell selection, navigation and the clipboard. */
export const getIsDataColumn = <TData extends RowData>(
  column: GridColumn<TData> | undefined,
): boolean => column?.columnDef.enableCellSelection !== false;

/**
 * Columns whose `header` is their own render function draw their own header (e.g. select-all);
 * the rest get the grid's column header with its menu.
 */
export const getHasCustomHeader = <TData extends RowData>(column: GridColumn<TData>): boolean => {
  const { header } = column.columnDef;
  return header !== undefined && header !== renderDefaultHeader && !isTextHeader(header);
};

export const getRowCellValue = <TData extends RowData>(
  row: Row<DataGridFeatures, TData>,
  columnId: string,
): CellValue => row.getValue<CellValue>(columnId);

export const getRowIndexById = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  rowId: string,
): number => table.getRowModel().rowsById[rowId]?.getDisplayIndex() ?? -1;

/**
 * Visible leaf columns in display order — start-pinned, unpinned, end-pinned — the order cell
 * selection, navigation and the clipboard use. (`getVisibleLeafColumns` ignores pinning.)
 */
export const getDisplayColumns = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
): GridColumn<TData>[] => [
  ...table.getStartVisibleLeafColumns(),
  ...table.getCenterVisibleLeafColumns(),
  ...table.getEndVisibleLeafColumns(),
];

export const getDataColumnIds = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
): string[] =>
  getDisplayColumns(table)
    .filter(getIsDataColumn)
    .map((column) => column.id);

/** Which vertical borders a cell draws, so pinned-end columns get a leading edge. */
export const getColumnBorderVisibility = <TData extends RowData>(
  column: GridColumn<TData>,
  nextColumn: GridColumn<TData> | undefined,
) => {
  const isPinnedEnd = column.getIsPinned() === "end";
  const isBeforeEndPinned =
    nextColumn?.getIsPinned() === "end" && nextColumn.getIsFirstColumn("end");
  return {
    showEndBorder: !isBeforeEndPinned && !(isPinnedEnd && column.getIsLastColumn("end")),
    showStartBorder: isPinnedEnd && column.getIsFirstColumn("end"),
  };
};

export const getColumnPinningStyle = <TData extends RowData>(
  column: GridColumn<TData>,
): React.CSSProperties => {
  const isPinned = column.getIsPinned();
  return {
    background: "var(--background)",
    insetInlineEnd: isPinned === "end" ? `${column.getAfter("end")}px` : undefined,
    insetInlineStart: isPinned === "start" ? `${column.getStart("start")}px` : undefined,
    position: isPinned ? "sticky" : "relative",
    width: column.getSize(),
    zIndex: isPinned ? 20 : undefined,
  };
};

/**
 * The column `step` places away from `columnId` within its pinning region, or null when there
 * is none (the region's edge) or either column can't be reordered (utility columns,
 * `enableOrdering: false`).
 */
export const getColumnMoveTarget = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  columnId: string,
  step: number,
): GridColumn<TData> | null => {
  const column = table.getColumn(columnId);
  if (!column?.getCanOrder()) {
    return null;
  }
  const regionColumns = table.getPinnedVisibleLeafColumns(column.getIsPinned() || "center");
  const index = regionColumns.findIndex((item) => item.id === columnId);
  const target = index === -1 ? undefined : regionColumns[index + step];
  return target?.getCanOrder() ? target : null;
};

/**
 * Swaps a column with its neighbor within its pinning region: Shift+arrows on a header and the
 * column menu's "Move left/right". Unpinned moves go through `setColumnOrder` (so
 * `onColumnOrderChange` sees them), pinned ones through `setColumnPinning`.
 */
export const moveColumnBy = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  columnId: string,
  step: number,
): void => {
  const column = table.getColumn(columnId);
  const target = getColumnMoveTarget(table, columnId, step);
  if (!column || !target) {
    return;
  }
  const pinnedPosition = column.getIsPinned();
  if (pinnedPosition) {
    table.setColumnPinning((previous) => ({
      ...previous,
      [pinnedPosition]: swapItems(previous[pinnedPosition], columnId, target.id),
    }));
    return;
  }
  const leafColumnIds = table.getAllLeafColumns().map((leafColumn) => leafColumn.id);
  table.setColumnOrder((previous) =>
    swapItems(
      [
        ...previous.filter((id) => leafColumnIds.includes(id)),
        ...leafColumnIds.filter((id) => !previous.includes(id)),
      ],
      columnId,
      target.id,
    ),
  );
};
