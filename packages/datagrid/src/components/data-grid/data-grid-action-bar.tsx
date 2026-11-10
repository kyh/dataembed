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

import { useSelectedRowIds } from "../../hooks/use-data-grid-selection";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import { isNonEmpty } from "../../lib/data-grid-selection";
import type { NonEmpty } from "../../lib/data-grid-selection";

interface DataGridActionBarProps<TData extends RowData> extends Omit<
  ActionBarProps,
  "children" | "onOpenChange" | "open"
> {
  /** Your `ActionBarItem`s (from `@repo/ui/components/action-bar`), for the checked rows. */
  children: (rowIds: NonEmpty<string>) => React.ReactNode;
  table: Table<DataGridFeatures, TData>;
}

/**
 * Bulk actions for the checked rows: "N selected", a clear button and the items `children`
 * renders for them. Render it next to `<DataGrid>`: it portals to the page and opens itself while
 * rows are checked.
 */
export const DataGridActionBar = <TData extends RowData>({
  children,
  table,
  ...props
}: DataGridActionBarProps<TData>) => {
  const rowIds = useSelectedRowIds(table);

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        table.select({ type: "clear" });
      }
    },
    [table],
  );

  if (!isNonEmpty(rowIds)) {
    return null;
  }
  return (
    <ActionBar data-grid-popover="" open onOpenChange={onOpenChange} {...props}>
      <ActionBarSelection>
        {rowIds.length} selected
        <ActionBarClose />
      </ActionBarSelection>
      <ActionBarSeparator />
      <ActionBarGroup>{children(rowIds)}</ActionBarGroup>
    </ActionBar>
  );
};
