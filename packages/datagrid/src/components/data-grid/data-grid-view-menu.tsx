"use client";

import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { Settings2Icon } from "lucide-react";
import type * as React from "react";

import { Button } from "@repo/ui/components/button";
import {
  Faceted,
  FacetedContent,
  FacetedEmpty,
  FacetedGroup,
  FacetedInput,
  FacetedItem,
  FacetedItemIndicator,
  FacetedList,
  FacetedTrigger,
} from "@repo/ui/components/faceted";
import { cn } from "cn";

import { getColumnLabel } from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";

interface DataGridViewMenuProps<TData extends RowData> extends React.ComponentProps<
  typeof FacetedContent
> {
  disabled?: boolean;
  table: Table<DataGridFeatures, TData>;
}

/** Column visibility toggles ("View"); hidden state lives in `state.columnVisibility`. */
export const DataGridViewMenu = <TData extends RowData>({
  className,
  disabled,
  table,
  ...props
}: DataGridViewMenuProps<TData>) => {
  const columns = table
    .getAllLeafColumns()
    .filter((column) => column.accessorFn !== undefined && column.getCanHide());

  return (
    <Subscribe source={table.atoms.columnVisibility}>
      {(columnVisibility) => (
        <Faceted>
          <FacetedTrigger
            render={<Button aria-label="Toggle columns" variant="outline" disabled={disabled} />}
          >
            <Settings2Icon className="text-muted-foreground" />
            View
          </FacetedTrigger>
          <FacetedContent align="end" className={cn("w-56", className)} {...props}>
            <FacetedInput placeholder="Search fields..." />
            <FacetedList>
              <FacetedEmpty>No fields found.</FacetedEmpty>
              <FacetedGroup>
                {columns.map((column) => {
                  const label = getColumnLabel(column);
                  return (
                    <FacetedItem
                      key={column.id}
                      value={column.id}
                      keywords={[label]}
                      checked={columnVisibility[column.id] !== false}
                      onSelect={() => column.toggleVisibility()}
                    >
                      <span className="truncate">{label}</span>
                      <FacetedItemIndicator />
                    </FacetedItem>
                  );
                })}
              </FacetedGroup>
            </FacetedList>
          </FacetedContent>
        </Faceted>
      )}
    </Subscribe>
  );
};
