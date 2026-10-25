"use client";

import type { CellContext, ColumnDef, Row, RowData } from "@tanstack/react-table";
import { EllipsisIcon } from "lucide-react";
import type * as React from "react";

import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import { ACTIONS_COLUMN_ID } from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";

export type DataGridRowActionsContext<TData extends RowData> = Pick<
  CellContext<DataGridFeatures, TData>,
  "row" | "table"
>;

export interface DataGridActionsColumnOptions<TData extends RowData> extends Omit<
  Partial<ColumnDef<DataGridFeatures, TData>>,
  "cell" | "header" | "id"
> {
  /** Menu items for a row (`DropdownMenuItem`s from `@repo/ui/components/dropdown-menu`). */
  actions: (context: DataGridRowActionsContext<TData>) => React.ReactNode;
  getAriaLabel?: (row: Row<DataGridFeatures, TData>) => string;
}

const getDefaultAriaLabel = <TData extends RowData>(row: Row<DataGridFeatures, TData>) =>
  `Open actions for row ${row.getDisplayIndex() + 1}`;

/** A per-row "⋯" menu column (`id: "actions"`); pin it to the end with `columnPinning`. */
export const getDataGridActionsColumn = <TData extends RowData>({
  actions,
  enableHiding = false,
  enableResizing = false,
  enableSorting = false,
  getAriaLabel = getDefaultAriaLabel,
  size = 56,
  ...props
}: DataGridActionsColumnOptions<TData>): ColumnDef<DataGridFeatures, TData> => ({
  cell: ({ row, table }) => (
    <div className="-mx-3 flex justify-center">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={getAriaLabel(row)}
              variant="ghost"
              size="icon-xs"
              tabIndex={-1}
              className="text-muted-foreground data-popup-open:bg-accent"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent data-grid-popover="" align="end" className="w-48">
          {actions({ row, table })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  ),
  enableHiding,
  enableResizing,
  enableSorting,
  header: () => <span className="sr-only">Actions</span>,
  id: ACTIONS_COLUMN_ID,
  minSize: size,
  size,
  ...props,
});
