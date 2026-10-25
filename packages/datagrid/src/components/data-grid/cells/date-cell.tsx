"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Calendar } from "@repo/ui/components/calendar";
import { Popover, PopoverContent } from "@repo/ui/components/popover";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import {
  formatDateForDisplay,
  formatDateToString,
  parseLocalDate,
} from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";

/** The cell's horizontal padding (px-2), so the calendar lines up with the cell edge. */
const CELL_PADDING = 8;

/** A calendar date (`YYYY-MM-DD`); ISO timestamps display in the viewer's local date. */
export const DateCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = cell.getValue<CellValue>();
  const selectedDate = parseLocalDate(value) ?? undefined;
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const onSelect = React.useCallback(
    (date: Date | undefined) => {
      if (date && !readOnly) {
        cell.setValue(formatDateToString(date));
      }
      cell.table.stopEditing();
    },
    [cell, readOnly],
  );

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        cell.table.stopEditing();
      }
    },
    [cell],
  );

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (isEditing && event.key === "Tab") {
        event.preventDefault();
        cell.table.stopEditing({ direction: event.shiftKey ? "shift+tab" : "tab" });
      }
    },
    [cell, isEditing],
  );

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onWrapperKeyDown}>
        <span data-slot="data-grid-cell-content">{formatDateForDisplay(value)}</span>
      </DataGridCellWrapper>
      <Popover open={isEditing} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={getColumnLabel(cell.column)}
          data-grid-cell-editor=""
          anchor={wrapperRef}
          align="start"
          alignOffset={-CELL_PADDING}
          className="w-auto gap-0 p-0"
        >
          <Calendar
            autoFocus
            captionLayout="dropdown"
            mode="single"
            defaultMonth={selectedDate}
            selected={selectedDate}
            onSelect={onSelect}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
