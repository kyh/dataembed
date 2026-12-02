"use client";

import { Checkbox } from "@repo/ui/components/checkbox";
import { Subscribe } from "@tanstack/react-table";
import type { CellContext, ColumnDef, HeaderContext, RowData } from "@tanstack/react-table";
import { cn } from "cn";
import * as React from "react";

import { SELECT_COLUMN_ID } from "../../lib/data-grid-columns.ts";
import type { DataGridFeatures } from "../../lib/data-grid-features.ts";

type SelectCheckboxProps = Omit<React.ComponentProps<typeof Checkbox>, "id"> & {
  rowNumber?: number;
};

const SelectCheckbox = ({ checked, className, rowNumber, ...props }: SelectCheckboxProps) => {
  const id = React.useId();

  return (
    <div className="group relative -my-2 -ms-3 -me-2 h-[calc(100%+1rem)] py-2 ps-3 pe-2">
      {rowNumber === undefined ? null : (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-s-3 top-2 flex size-4 translate-y-[2px] items-center justify-center text-xs text-muted-foreground tabular-nums group-hover:opacity-0 group-has-focus-visible:opacity-0",
            checked === true && "opacity-0",
          )}
        >
          {rowNumber}
        </div>
      )}
      <Checkbox
        id={id}
        nativeButton
        render={(buttonProps) => <button type="button" {...buttonProps} />}
        tabIndex={-1}
        checked={checked}
        className={cn(
          "relative translate-y-[2px] transition-none hover:border-primary/40",
          rowNumber !== undefined &&
            "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-checked:opacity-100",
          className,
        )}
        {...props}
      />
      {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- an invisible hitbox for the checkbox above, which carries its own aria-label */}
      <label htmlFor={id} className="absolute inset-0 cursor-pointer" />
    </div>
  );
};

const SelectAllHeader = <TData extends RowData>({
  table,
}: Pick<HeaderContext<DataGridFeatures, TData>, "table">) => {
  const onCheckedChange = (checked: boolean) => table.select({ checked, type: "all-rows" });

  return (
    <Subscribe
      source={table.store}
      selector={() => {
        const selection = table.getSelection();
        const checkedCount = selection.kind === "rows" ? selection.rowIds.length : 0;
        const isAllChecked = checkedCount > 0 && checkedCount === table.getRowModel().rows.length;

        return { checked: isAllChecked, indeterminate: checkedCount > 0 && !isAllChecked };
      }}
    >
      {({ checked, indeterminate }) => (
        <SelectCheckbox
          aria-label="Select all loaded rows"
          checked={checked}
          indeterminate={indeterminate}
          onCheckedChange={(next) => {
            onCheckedChange(next);
          }}
        />
      )}
    </Subscribe>
  );
};

type CheckboxClick = NonNullable<SelectCheckboxProps["onClick"]>;

const SelectRowCell = <TData extends RowData>({
  column,
  row,
  table,
}: Pick<CellContext<DataGridFeatures, TData>, "column" | "row" | "table">) => {
  const rowNumber = row.getDisplayIndex() + 1;

  const toggle = (extend: boolean) =>
    table.select({ cell: { columnId: column.id, rowId: row.id }, extend, type: "toggle-row" });

  const onCheckedChange = () => toggle(false);

  const onClick: CheckboxClick = (event) => {
    if (event.shiftKey) {
      event.preventBaseUIHandler();
      toggle(true);
    }
  };

  return (
    <SelectCheckbox
      aria-label={`Select row ${rowNumber}`}
      checked={row.getIsSelected()}
      rowNumber={rowNumber}
      onCheckedChange={() => {
        onCheckedChange();
      }}
      onClick={onClick}
    />
  );
};

/**
 * The row-selection column (`id: "select"`): a select-all header and per-row checkboxes, each
 * showing its row number until hovered or checked, with Shift-click runs. Only loaded rows count;
 * read them with `useSelectedRowIds(table)` (or `table.getSelection()`). A utility column: out of
 * cell selection and keyboard reordering.
 */
export const getDataGridSelectColumn = <TData extends RowData>() =>
  ({
    cell: ({ column, row, table }) => <SelectRowCell table={table} column={column} row={row} />,
    enableCellSelection: false,
    enableHiding: false,
    enableOrdering: false,
    enableResizing: false,
    enableSorting: false,
    header: ({ table }) => <SelectAllHeader table={table} />,
    id: SELECT_COLUMN_ID,
    minSize: 40,
    size: 40,
  }) satisfies ColumnDef<DataGridFeatures, TData>;
