import type {
  CellContext,
  Column,
  HeaderContext,
  Row,
  RowData,
  Table,
} from "@tanstack/react-table";
import type { ReactNode } from "react";

import type { DataGridFeatures } from "./data-grid-features.ts";
import { swapItems } from "./data-grid-layout.ts";
import type { CellValue } from "./data-grid-types.ts";
import { getTextCellValue } from "./data-grid-values.ts";

/** The row-selection column's id (a utility column: no data, not a cell, not reorderable). */
export const SELECT_COLUMN_ID = "select";

type GridColumn<TData extends RowData> = Column<DataGridFeatures, TData>;

/** The default `columnDef.cell`: the value as text. Its identity marks a column as non-custom. */
export const renderDefaultCell = <TData extends RowData>(
  context: CellContext<DataGridFeatures, TData>,
) => getTextCellValue(context.getValue<CellValue>());

const isTextHeader = (
  header: string | ((props: never) => ReactNode) | undefined,
): header is string => typeof header === "string";

export const getColumnLabel = <TData extends RowData>(column: GridColumn<TData>) => {
  const { header, meta } = column.columnDef;

  if (meta !== undefined && meta.label !== undefined && meta.label !== "") {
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
) => getColumnLabel(context.column);

/** A custom cell renders through `columnDef.cell` and has no core variant. */
export const getHasCustomCell = <TData extends RowData>(column: GridColumn<TData>) => {
  const { cell, meta } = column.columnDef;

  return !meta?.cell?.variant && cell !== undefined && cell !== renderDefaultCell;
};

/** Data columns take part in cell selection, navigation and the clipboard. */
export const getIsDataColumn = <TData extends RowData>(column: GridColumn<TData> | undefined) =>
  column?.columnDef.enableCellSelection !== false;

/**
 * Columns whose `header` is their own render function draw their own header (e.g. select-all);
 * the rest get the grid's column header with its menu.
 */
export const getHasCustomHeader = <TData extends RowData>(column: GridColumn<TData>) => {
  const { header } = column.columnDef;

  return header !== undefined && header !== renderDefaultHeader && !isTextHeader(header);
};

export const getRowCellValue = <TData extends RowData>(
  row: Row<DataGridFeatures, TData>,
  columnId: string,
) => row.getValue<CellValue>(columnId);

export const getRowIndexById = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  rowId: string,
) => table.getRowModel().rowsById[rowId]?.getDisplayIndex() ?? -1;

/**
 * Visible leaf columns in display order — start-pinned, unpinned, end-pinned — the order cell
 * selection, navigation and the clipboard use. (`getVisibleLeafColumns` ignores pinning.)
 */
export const getDisplayColumns = <TData extends RowData>(table: Table<DataGridFeatures, TData>) => [
  ...table.getStartVisibleLeafColumns(),
  ...table.getCenterVisibleLeafColumns(),
  ...table.getEndVisibleLeafColumns(),
];

export const getDataColumnIds = <TData extends RowData>(table: Table<DataGridFeatures, TData>) =>
  getDisplayColumns(table)
    .filter(getIsDataColumn)
    .map((column) => column.id);

/**
 * The unpinned column `step` places away from `columnId`, or null at an edge, when either column
 * can't be reordered (utility columns, `enableOrdering: false`) or `columnId` is pinned or hidden:
 * pinned columns stay put, as a saved view rebuilds pin order from column order.
 */
export const getColumnMoveTarget = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  columnId: string,
  step: number,
) => {
  const columns = table.getCenterVisibleLeafColumns();
  const index = columns.findIndex((item) => item.id === columnId);
  const target = columns[index]?.getCanOrder() === true ? columns[index + step] : undefined;

  return target?.getCanOrder() === true ? target : null;
};

/**
 * Swaps an unpinned column with its neighbor through `setColumnOrder` (so `onColumnOrderChange`
 * sees it): Shift+arrows on a header and the column menu's "Move left/right".
 */
export const moveColumnBy = <TData extends RowData>(
  table: Table<DataGridFeatures, TData>,
  columnId: string,
  step: number,
) => {
  const target = getColumnMoveTarget(table, columnId, step);

  if (!target) {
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
