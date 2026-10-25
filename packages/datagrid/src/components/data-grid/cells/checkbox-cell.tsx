"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Checkbox } from "@repo/ui/components/checkbox";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getBooleanCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";

const stopPropagation = (event: React.SyntheticEvent) => event.stopPropagation();

/** Toggles in place (Space/Enter or a click on the focused cell); never enters edit mode. */
export const CheckboxCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isFocused, readOnly } = props;
  const checked = getBooleanCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const onCheckedChange = React.useCallback(
    (next: boolean) => {
      if (!readOnly) {
        cell.setValue(next);
      }
    },
    [cell, readOnly],
  );

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (isFocused && !readOnly && (event.key === " " || event.key === "Enter")) {
        event.preventDefault();
        event.stopPropagation();
        onCheckedChange(!checked);
      }
    },
    [checked, isFocused, onCheckedChange, readOnly],
  );

  const onWrapperClick = React.useCallback(
    (event: React.MouseEvent) => {
      if (isFocused && !readOnly) {
        event.preventDefault();
        event.stopPropagation();
        onCheckedChange(!checked);
      }
    },
    [checked, isFocused, onCheckedChange, readOnly],
  );

  // No preventDefault here: cancelling mousedown on a button can swallow the click (Firefox),
  // and the click is what toggles. Focus returns to the cell once the click lands.
  const onCheckboxMouseDown = React.useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.stopPropagation();
      cell.table.setFocusedCell(cell.row.id, cell.column.id);
    },
    [cell],
  );

  const onCheckboxClick = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    wrapperRef.current?.focus();
  }, []);

  return (
    <DataGridCellWrapper<TData>
      {...props}
      ref={wrapperRef}
      isEditing={false}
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
        onDoubleClick={stopPropagation}
        onMouseDown={onCheckboxMouseDown}
      />
    </DataGridCellWrapper>
  );
};
