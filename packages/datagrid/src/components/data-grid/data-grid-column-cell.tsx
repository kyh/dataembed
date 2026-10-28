import type { Column, RowData } from "@tanstack/react-table";
import type * as React from "react";

import { cn } from "cn";

import {
  getColumnBorderVisibility,
  getColumnPinningStyle,
  SELECT_COLUMN_ID,
} from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";

/** Holds the width of the columns windowed out of a header or body row. */
export const ColumnSpacer = ({ size }: { size: number }) => (
  <div aria-hidden="true" className="shrink-0" style={{ width: size }} />
);

interface ColumnCellLayoutParams<TData extends RowData> {
  column: Column<DataGridFeatures, TData>;
  /** The column displayed after this one, if any (pinned-end columns get a leading border). */
  nextColumn: Column<DataGridFeatures, TData> | undefined;
  /** The CSS variable holding the cell's width in px, set on the grid. */
  sizeVariable: string;
  stretchColumns: boolean;
}

/** One column's header or body cell: its borders, growth, pinning and width. */
export const getColumnCellLayout = <TData extends RowData>({
  column,
  nextColumn,
  sizeVariable,
  stretchColumns,
}: ColumnCellLayoutParams<TData>) => {
  const { showEndBorder, showStartBorder } = getColumnBorderVisibility(column, nextColumn);
  const isSelectColumn = column.id === SELECT_COLUMN_ID;
  return {
    className: cn({
      "border-e": showEndBorder && !isSelectColumn,
      "border-s": showStartBorder && !isSelectColumn,
      grow: stretchColumns && !isSelectColumn,
    }),
    style: {
      ...getColumnPinningStyle(column),
      width: `calc(var(${sizeVariable}) * 1px)`,
    } satisfies React.CSSProperties,
  };
};
