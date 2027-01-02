"use client";

import { Button } from "@repo/ui/components/button";
import {
  Faceted,
  FacetedContent,
  FacetedEmpty,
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
          <FacetedTrigger render={<Button aria-label="Toggle columns" variant="ghost" size="sm" />}>
            <Settings2Icon data-icon="inline-start" />
            <span className="max-sm:sr-only">View</span>
          </FacetedTrigger>
          <FacetedContent
            align="end"
            className="w-56"
            label="Fields to show"
            items={columns}
            itemToStringValue={getColumnLabel}
          >
            <FacetedInput placeholder="Search fields…" />
            <FacetedEmpty>No fields found.</FacetedEmpty>
            <FacetedList>
              {(column: (typeof columns)[number]) => (
                <FacetedItem
                  key={column.id}
                  value={column}
                  checked={columnVisibility[column.id] !== false}
                  onClick={() => {
                    column.toggleVisibility();
                  }}
                >
                  <span className="truncate">{getColumnLabel(column)}</span>
                  <FacetedItemIndicator />
                </FacetedItem>
              )}
            </FacetedList>
          </FacetedContent>
        </Faceted>
      )}
    </Subscribe>
  );
};
