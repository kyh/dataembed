"use client";

import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import {
  ActionBar,
  ActionBarClose,
  ActionBarGroup,
  ActionBarSelection,
  ActionBarSeparator,
} from "@repo/ui/components/action-bar";
import type { ActionBarProps } from "@repo/ui/components/action-bar";

import { useDataGridCounts } from "../../hooks/use-data-grid-counts";
import type { DataGridFeatures } from "../../lib/data-grid-features";

interface DataGridActionBarProps<TData extends RowData> extends Omit<
  ActionBarProps,
  "onOpenChange" | "open"
> {
  table: Table<DataGridFeatures, TData>;
}

/**
 * Bulk actions for the selected rows: "N selected", a clear button and your `ActionBarItem`s
 * (from `@repo/ui/components/action-bar`). Read the selection with `table.getSelectedRowIds()`.
 * Render it next to `<DataGrid>`: it portals to the page and opens itself while rows are selected.
 */
export const DataGridActionBar = <TData extends RowData>({
  children,
  table,
  ...props
}: DataGridActionBarProps<TData>) => {
  const { selectedRowCount } = useDataGridCounts(table);

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        table.clearSelection();
      }
    },
    [table],
  );

  return (
    <ActionBar
      data-grid-popover=""
      open={selectedRowCount > 0}
      onOpenChange={onOpenChange}
      {...props}
    >
      <ActionBarSelection>
        {selectedRowCount} selected
        <ActionBarClose />
      </ActionBarSelection>
      <ActionBarSeparator />
      <ActionBarGroup>{children}</ActionBarGroup>
    </ActionBar>
  );
};
