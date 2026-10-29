"use client";

import { Subscribe } from "@tanstack/react-table";
import type { CellContext, ColumnDef, HeaderContext, RowData } from "@tanstack/react-table";
import * as React from "react";

import { Checkbox } from "@repo/ui/components/checkbox";
import { cn } from "cn";

import { SELECT_COLUMN_ID } from "../../lib/data-grid-columns";
import type { DataGridFeatures } from "../../lib/data-grid-features";

type SelectCheckboxProps = Omit<React.ComponentProps<typeof Checkbox>, "id"> & {
  /** Shows the row number until hovered or checked. */
  rowNumber?: number;
};

/**
 * A checkbox with a hitbox covering the whole cell, optionally showing the row number. The
 * checkbox is a native button (Base UI's way to label one with a sibling `<label>`): the hitbox
 * then clicks the checkbox itself, modifier keys included, so a Shift-click reaches its `onClick`.
 */
const SelectCheckbox = ({ checked, className, rowNumber, ...props }: SelectCheckboxProps) => {
  const id = React.useId();
  return (
    <div className="group relative -my-1.5 -ms-3 -me-2 h-[calc(100%+0.75rem)] py-1.5 ps-3 pe-2">
      {rowNumber === undefined ? null : (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-s-3 top-1.5 flex size-4 translate-y-[3.5px] items-center justify-center text-xs text-muted-foreground tabular-nums group-hover:opacity-0 group-has-focus-visible:opacity-0",
            checked && "opacity-0",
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
          "relative translate-y-[3.5px] transition-none hover:border-primary/40",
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
  const onCheckedChange = React.useCallback(
    (checked: boolean) => table.toggleAllPageRowsSelected(checked),
    [table],
  );
  return (
    <Subscribe
      source={table.atoms.rowSelection}
      selector={() => {
        const hasSelection = table.getIsSomeRowsSelected();
        const isAllSelected = hasSelection && table.getIsAllPageRowsSelected();
        return { checked: isAllSelected, indeterminate: hasSelection && !isAllSelected };
      }}
    >
      {({ checked, indeterminate }) => (
        <SelectCheckbox
          aria-label="Select all loaded rows"
          checked={checked}
          indeterminate={indeterminate}
          onCheckedChange={onCheckedChange}
        />
      )}
    </Subscribe>
  );
};

type CheckboxClick = NonNullable<SelectCheckboxProps["onClick"]>;

const SelectRowCell = <TData extends RowData>({
  column,
  row,
  showRowNumbers,
  table,
}: Pick<CellContext<DataGridFeatures, TData>, "column" | "row" | "table"> & {
  showRowNumbers: boolean;
}) => {
  const rowNumber = showRowNumbers ? row.getDisplayIndex() + 1 : undefined;

  const toggle = React.useCallback(
    (checked: boolean, shiftKey: boolean) => {
      table.setFocusedCell(row.id, column.id);
      row.getToggleSelectedHandler()({ shiftKey, target: { checked } });
    },
    [column.id, row, table],
  );

  const onCheckedChange = React.useCallback((checked: boolean) => toggle(checked, false), [toggle]);

  // Shift-click selects the range from the last toggled row, in place of the checkbox's own toggle.
  const onClick = React.useCallback<CheckboxClick>(
    (event) => {
      if (event.shiftKey) {
        event.preventBaseUIHandler();
        toggle(!row.getIsSelected(), true);
      }
    },
    [row, toggle],
  );

  return (
    <SelectCheckbox
      aria-label={rowNumber === undefined ? "Select row" : `Select row ${rowNumber}`}
      checked={row.getIsSelected()}
      rowNumber={rowNumber}
      onCheckedChange={onCheckedChange}
      onClick={onClick}
    />
  );
};

export interface DataGridSelectColumnOptions<TData extends RowData> extends Omit<
  Partial<ColumnDef<DataGridFeatures, TData>>,
  "cell" | "header" | "id"
> {
  /** Show row numbers that turn into checkboxes on hover. */
  showRowNumbers?: boolean;
}

/**
 * The row-selection column (`id: "select"`): a select-all header and per-row checkboxes with
 * Shift-click ranges. Selection covers loaded rows; read it from `state.rowSelection`.
 */
export const getDataGridSelectColumn = <TData extends RowData>({
  enableHiding = false,
  enableResizing = false,
  enableSorting = false,
  showRowNumbers = false,
  size = 40,
  ...props
}: DataGridSelectColumnOptions<TData> = {}): ColumnDef<DataGridFeatures, TData> => ({
  cell: ({ column, row, table }) => (
    <SelectRowCell table={table} column={column} row={row} showRowNumbers={showRowNumbers} />
  ),
  enableHiding,
  enableResizing,
  enableSorting,
  header: ({ table }) => <SelectAllHeader table={table} />,
  id: SELECT_COLUMN_ID,
  size,
  ...props,
});
