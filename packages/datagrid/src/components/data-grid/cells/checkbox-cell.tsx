"use client";

import { Checkbox } from "@repo/ui/components/checkbox";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns.ts";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types.ts";
import { getBooleanCellValue } from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";

/** Toggles in place (Space/Enter or a click on the focused cell); it has no editor to open. */
export const CheckboxCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus, readOnly } = props;
  const isFocused = focus.kind === "focused";
  const checked = getBooleanCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const onCheckedChange = (next: boolean) => {
    cell.setValue(next);
  };

  const onWrapperKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isFocused || readOnly || (event.key !== " " && event.key !== "Enter")) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    onCheckedChange(!checked);
  };

  const onWrapperClick = (event: React.MouseEvent) => {
    if (isFocused && !readOnly) {
      event.preventDefault();
      event.stopPropagation();
      onCheckedChange(!checked);
    }
  };

  const onCheckboxMouseDown = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    cell.table.select({
      anchor: { columnId: cell.column.id, rowId: cell.row.id },
      type: "range",
    });
  };

  const onCheckboxClick = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    wrapperRef.current?.focus();
  };

  return (
    <DataGridCellWrapper<TData>
      {...props}
      ref={wrapperRef}
      onClick={onWrapperClick}
      onKeyDown={onWrapperKeyDown}
      className="flex size-full justify-center"
    >
      <Checkbox
        aria-label={getColumnLabel(cell.column)}
        tabIndex={-1}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={readOnly}
        className="border-primary"
        onClick={onCheckboxClick}
        onMouseDown={onCheckboxMouseDown}
      />
    </DataGridCellWrapper>
  );
};
