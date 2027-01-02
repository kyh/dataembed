"use client";

import {
  ActionBar,
  ActionBarClose,
  ActionBarGroup,
  ActionBarSelection,
  ActionBarSeparator,
} from "@repo/ui/components/action-bar";
import type { RowData, Table } from "@tanstack/react-table";
import * as React from "react";

import { useSelectedRowIds } from "../../hooks/use-data-grid-selection.ts";
import type { DataGridFeatures } from "../../lib/data-grid-features.ts";
import { isNonEmpty } from "../../lib/data-grid-selection.ts";
import type { NonEmpty } from "../../lib/data-grid-selection.ts";

interface DataGridActionBarProps<TData extends RowData> {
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

  return (
    <ActionBar
      aria-label="Selected rows"
      data-grid-popover=""
      open={isNonEmpty(rowIds)}
      onOpenChange={onOpenChange}
    >
      <ActionBarSelection>
        {rowIds.length} selected
        <ActionBarClose />
      </ActionBarSelection>
      <ActionBarSeparator />
      <ActionBarGroup>{isNonEmpty(rowIds) ? children(rowIds) : null}</ActionBarGroup>
    </ActionBar>
  );
};
