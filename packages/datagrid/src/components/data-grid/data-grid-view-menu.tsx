"use client";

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
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import { Settings2Icon } from "lucide-react";

import { getColumnLabel } from "../../lib/data-grid-columns.ts";
import type { DataGridFeatures } from "../../lib/data-grid-features.ts";

/** Column visibility toggles ("View"); hidden state lives in `state.columnVisibility`. */
export const DataGridViewMenu = <TData extends RowData>({
  table,
}: {
  table: Table<DataGridFeatures, TData>;
}) => {
  const columns = table
    .getAllLeafColumns()
    .filter((column) => column.accessorFn !== undefined && column.getCanHide());

  return (
    <Subscribe source={table.atoms.columnVisibility}>
      {(columnVisibility) => (
        <Faceted>
          <FacetedTrigger
            render={<Button aria-label="Toggle columns" variant="outline" size="sm" />}
          >
            <Settings2Icon className="text-muted-foreground" />
            <span className="max-sm:sr-only">View</span>
          </FacetedTrigger>
          <FacetedContent align="end" className="w-56">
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
                      onSelect={() => {
                        column.toggleVisibility();
                      }}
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
