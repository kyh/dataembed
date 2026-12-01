"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */

import { flexRender, Subscribe } from "@tanstack/react-table";
import type { Header, HeaderGroup, RowData, Table, TableState } from "@tanstack/react-table";
import { cn } from "cn";
import * as React from "react";

import { getColumnCellLayout } from "../../lib/data-grid-column-layout.ts";
import { getHasCustomHeader } from "../../lib/data-grid-columns.ts";
import type { DataGridFeatures } from "../../lib/data-grid-features.ts";
import { getWindowedColumns } from "../../lib/data-grid-layout.ts";
import type { ColumnWindow } from "../../lib/data-grid-types.ts";
import { memoGeneric } from "../../lib/memo-generic.ts";
import { ColumnSpacer } from "./data-grid-column-cell.tsx";
import { DataGridColumnHeader } from "./data-grid-column-header.tsx";
import type { ColumnMenuItemsRenderer } from "./data-grid-column-header.tsx";

interface DataGridHeaderProps<TData extends RowData> {
  columnWindow: ColumnWindow | null;
  headerGroups: HeaderGroup<DataGridFeatures, TData>[];
  headerRef: React.RefObject<HTMLDivElement | null>;
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  table: Table<DataGridFeatures, TData>;
}

const selectHeaderState = (state: TableState<DataGridFeatures>) => ({
  columnSizing: state.columnSizing,
  resizingColumnId: state.columnResizing.isResizingColumn,
  sorting: state.sorting,
});

const onHeaderCellMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
  if (!event.currentTarget.querySelector("button, input, a[href]")) {
    event.preventDefault();
  }
};

const directionOf = (desc: boolean) => (desc ? "descending" : "ascending");

const getAriaSort = (sorting: TableState<DataGridFeatures>["sorting"], columnId: string) => {
  const [primary] = sorting;

  return primary?.id === columnId ? directionOf(primary.desc) : undefined;
};

interface HeaderCellContentProps<TData extends RowData> {
  className: string;
  header: Header<DataGridFeatures, TData>;
  isAnyColumnResizing: boolean;
  renderColumnMenuItems?: ColumnMenuItemsRenderer<TData>;
  table: Table<DataGridFeatures, TData>;
}

const HeaderCellContent = <TData extends RowData>({
  className,
  header,
  isAnyColumnResizing,
  renderColumnMenuItems,
  table,
}: HeaderCellContentProps<TData>) => {
  if (!getHasCustomHeader(header.column)) {
    return (
      <DataGridColumnHeader
        table={table}
        header={header}
        className={className}
        isAnyColumnResizing={isAnyColumnResizing}
        renderMenuItems={renderColumnMenuItems}
      />
    );
  }

  return (
    <div
      className={cn(
        "size-full h-9 px-3 py-2 group-focus-within/header:ring-1 group-focus-within/header:ring-ring group-focus-within/header:ring-inset",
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
  table,
}: DataGridHeaderProps<TData>) => (
  <Subscribe source={table.store} selector={selectHeaderState}>
    {({ resizingColumnId, sorting }) => (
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
                return <ColumnSpacer key={entry.key} size={entry.size} />;
              }

              const { colIndex, item: header } = entry;
              const { column } = header;

              const layout = getColumnCellLayout({
                column,
                nextColumn: headerGroup.headers[colIndex + 1]?.column,
                width: header.getSize(),
              });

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
                  className={cn("group/header relative", layout.className)}
                  style={layout.style}
                >
                  {header.isPlaceholder ? null : (
                    <HeaderCellContent
                      table={table}
                      header={header}
                      className={cornerClassName}
                      isAnyColumnResizing={resizingColumnId !== false}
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
  previous.renderColumnMenuItems === next.renderColumnMenuItems;

export const DataGridHeader = memoGeneric(DataGridHeaderImpl, getIsSameHeader);
