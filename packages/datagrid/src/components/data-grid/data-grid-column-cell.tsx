import type { Column, RowData } from "@tanstack/react-table";
import { cn } from "cn";
import type * as React from "react";

import { SELECT_COLUMN_ID } from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";

/** Holds the width of the columns windowed out of a header or body row. */
export const ColumnSpacer = ({ size }: { size: number }) => (
  <div aria-hidden="true" className="shrink-0" style={{ width: size }} />
);

type GridColumn<TData extends RowData> = Column<DataGridFeatures, TData>;

export interface ColumnCellLayout {
  className: string;
  style: React.CSSProperties;
}

interface ColumnCellLayoutParams<TData extends RowData> {
  column: GridColumn<TData>;
  /** The column displayed after this one, if any (pinned-end columns get a leading border). */
  nextColumn: GridColumn<TData> | undefined;
  /** In px. */
  width: number;
}

/** One column's header or body cell: its borders, pinning and width. */
export const getColumnCellLayout = <TData extends RowData>({
  column,
  nextColumn,
  width,
}: ColumnCellLayoutParams<TData>) => {
  const isPinned = column.getIsPinned();
  const isPinnedEnd = isPinned === "end";

  const isBeforeEndPinned =
    nextColumn?.getIsPinned() === "end" && nextColumn.getIsFirstColumn("end");

  const isSelectColumn = column.id === SELECT_COLUMN_ID;

  return {
    className: cn({
      "border-e":
        !isSelectColumn && !isBeforeEndPinned && !(isPinnedEnd && column.getIsLastColumn("end")),
      "border-s": !isSelectColumn && isPinnedEnd && column.getIsFirstColumn("end"),
    }),
    style: {
      background: "var(--background)",
      insetInlineEnd: isPinnedEnd ? `${column.getAfter("end")}px` : undefined,
      insetInlineStart: isPinned === "start" ? `${column.getStart("start")}px` : undefined,
      position: isPinned === false ? "relative" : "sticky",
      width,
      zIndex: isPinned === false ? undefined : 20,
    },
  } satisfies ColumnCellLayout;
};

/** Changes exactly when a body cell's layout does: an order, a pin or a width. */
export const getColumnLayoutKey = <TData extends RowData>(columns: GridColumn<TData>[]) =>
  columns.map((column) => `${column.id}:${column.getIsPinned()}:${column.getSize()}`).join(",");

/** The body cells' layout by column id; `columns` are the visible ones in display order. */
export const getBodyColumnLayouts = <TData extends RowData>(columns: GridColumn<TData>[]) =>
  new Map(
    columns.map((column, index) => [
      column.id,
      getColumnCellLayout({ column, nextColumn: columns[index + 1], width: column.getSize() }),
    ]),
  ) satisfies ReadonlyMap<string, ColumnCellLayout>;
