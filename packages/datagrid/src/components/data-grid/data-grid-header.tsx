"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { flexRender, Subscribe } from "@tanstack/react-table";
import type { Header, HeaderGroup, RowData, Table, TableState } from "@tanstack/react-table";
import * as React from "react";

import { cn } from "cn";

import {
  getColumnBorderVisibility,
  getColumnPinningStyle,
  getHasCustomHeader,
  SELECT_COLUMN_ID,
} from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import { getWindowedColumns } from "../../lib/data-grid-layout";
import type { ColumnWindow } from "../../lib/data-grid-types";
import { DataGridColumnHeader } from "./data-grid-column-header";
import type { ColumnMenuItemsRenderer } from "./data-grid-column-header";

interface DataGridHeaderProps<TData extends RowData> {
  columnWindow: ColumnWindow | null;
  headerGroups: HeaderGroup<DataGridFeatures, TData>[];
  headerRef: React.RefObject<HTMLDivElement | null>;
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  stretchColumns: boolean;
  table: Table<DataGridFeatures, TData>;
}

const selectHeaderState = (state: TableState<DataGridFeatures>) => ({
  columnOrder: state.columnOrder,
  columnPinning: state.columnPinning,
  columnResizing: state.columnResizing,
  columnSizing: state.columnSizing,
  columnVisibility: state.columnVisibility,
  sorting: state.sorting,
});

/** Header cells without a focusable control don't take focus on mousedown. */
const onHeaderCellMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
  if (!event.currentTarget.querySelector("button, input, a[href]")) {
    event.preventDefault();
  }
};

const getAriaSort = (sorting: TableState<DataGridFeatures>["sorting"], columnId: string) => {
  const [primary] = sorting;
  if (primary?.id !== columnId) {
    return;
  }
  return primary.desc ? "descending" : "ascending";
};

interface HeaderCellContentProps<TData extends RowData> {
  className: string;
  header: Header<DataGridFeatures, TData>;
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  table: Table<DataGridFeatures, TData>;
}

const HeaderCellContent = <TData extends RowData>({
  className,
  header,
  renderColumnMenuItems,
  table,
}: HeaderCellContentProps<TData>) => {
  if (!getHasCustomHeader(header.column)) {
    return (
      <DataGridColumnHeader
        table={table}
        header={header}
        className={className}
        renderMenuItems={renderColumnMenuItems}
      />
    );
  }
  return (
    <div
      className={cn(
        "size-full px-3 py-1.5 group-focus-within/header:ring-1 group-focus-within/header:ring-ring group-focus-within/header:ring-inset",
        className,
      )}
    >
      {flexRender(header.column.columnDef.header, header.getContext())}
    </div>
  );
};

const DataGridHeaderImpl = <TData extends RowData>({
  columnWindow,
  headerGroups,
  headerRef,
  renderColumnMenuItems,
  stretchColumns,
  table,
}: DataGridHeaderProps<TData>) => (
  <Subscribe source={table.store} selector={selectHeaderState}>
    {({ sorting }) => (
      <div
        role="rowgroup"
        data-slot="data-grid-header"
        ref={headerRef}
        className="sticky top-0 z-30 grid border-b bg-background"
      >
        {headerGroups.map((headerGroup, rowIndex) => (
          <div
            key={headerGroup.id}
            role="row"
            aria-rowindex={rowIndex + 1}
            data-slot="data-grid-header-row"
            tabIndex={-1}
            className="flex w-full"
          >
            {getWindowedColumns(headerGroup.headers, columnWindow).map((entry) => {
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
              const { colIndex, item: header } = entry;
              const { column } = header;
              const isSelectColumn = column.id === SELECT_COLUMN_ID;
              const { showEndBorder, showStartBorder } = getColumnBorderVisibility(
                column,
                headerGroup.headers[colIndex + 1]?.column,
              );
              const cornerClassName = cn(
                rowIndex === 0 && {
                  "rounded-se-[calc(var(--radius-md)-1px)]":
                    colIndex === headerGroup.headers.length - 1,
                  "rounded-ss-[calc(var(--radius-md)-1px)]": colIndex === 0,
                },
              );

              return (
                <div
                  key={header.id}
                  role="columnheader"
                  aria-colindex={colIndex + 1}
                  aria-sort={getAriaSort(sorting, column.id)}
                  data-slot="data-grid-header-cell"
                  data-column-id={column.id}
                  tabIndex={-1}
                  onMouseDown={onHeaderCellMouseDown}
                  className={cn("group/header relative", {
                    "border-e": showEndBorder && !isSelectColumn,
                    "border-s": showStartBorder && !isSelectColumn,
                    grow: stretchColumns && !isSelectColumn,
                  })}
                  style={{
                    ...getColumnPinningStyle(column),
                    width: `calc(var(--header-${header.id}-size) * 1px)`,
                  }}
                >
                  {header.isPlaceholder ? null : (
                    <HeaderCellContent
                      table={table}
                      header={header}
                      className={cornerClassName}
                      renderColumnMenuItems={renderColumnMenuItems}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    )}
  </Subscribe>
);

const getIsSameHeader = <TData extends RowData>(
  previous: DataGridHeaderProps<TData>,
  next: DataGridHeaderProps<TData>,
) =>
  previous.table.atoms === next.table.atoms &&
  previous.headerGroups === next.headerGroups &&
  previous.columnWindow === next.columnWindow &&
  previous.headerRef === next.headerRef &&
  previous.renderColumnMenuItems === next.renderColumnMenuItems &&
  previous.stretchColumns === next.stretchColumns;

/** The sticky header row(s). Columns with a string (or no) `header` get the column menu. */
// SAFETY: React.memo erases the generic parameter; the memoized component renders exactly
// DataGridHeaderImpl, so restoring its generic signature is sound.
export const DataGridHeader = React.memo(
  DataGridHeaderImpl,
  getIsSameHeader,
) as typeof DataGridHeaderImpl;
