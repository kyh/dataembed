"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Calendar } from "@repo/ui/components/calendar";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Popover, PopoverContent } from "@repo/ui/components/popover";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import {
  combineDateAndTime,
  formatDateForDisplay,
  formatDateToString,
  formatTimeOfDay,
  parseLocalDate,
} from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { useEditSessionCommit } from "./use-edit-session-commit";

/** The cell's horizontal padding (px-2), so the calendar lines up with the cell edge. */
const CELL_PADDING = 8;

/**
 * A calendar date (`YYYY-MM-DD`); ISO timestamps display in the viewer's local date. With
 * `withTime` it is a timestamp: it shows the local date and time, edits with a time input under
 * the calendar, and writes an ISO instant. Picking a day keeps the time of day; a changed time
 * is saved when the editor closes (Enter, Tab, a click elsewhere); Escape discards it.
 */
export const DateCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = cell.getValue<CellValue>();
  const cellOpts = cell.column.columnDef.meta?.cell;
  const withTime = cellOpts?.variant === "date" && cellOpts.withTime === true;
  const selectedDate = React.useMemo(() => parseLocalDate(value) ?? undefined, [value]);
  const initialTime = selectedDate ? formatTimeOfDay(selectedDate) : "";
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const timeInputId = React.useId();
  // The time typed in the editor; it outlives the input, which unmounts when the editor closes.
  const timeRef = React.useRef(initialTime);
  const wasEditingRef = React.useRef(false);

  /** Writes the picked `day` (or, with time, a changed time on the current day). */
  const commit = useEditSessionCommit(
    isEditing,
    React.useCallback(
      (day?: Date) => {
        if (readOnly) {
          return;
        }
        if (!withTime) {
          if (day) {
            cell.setValue(formatDateToString(day));
          }
          return;
        }
        const time = timeRef.current;
        // Without a picked day, only a changed time is saved: on the current day, or today.
        const target = day ?? (time === initialTime ? undefined : (selectedDate ?? new Date()));
        if (!target) {
          return;
        }
        const next = combineDateAndTime({ current: selectedDate ?? null, day: target, time });
        // Compare instants: the stored text may be spelled differently (no milliseconds).
        if (next.getTime() !== selectedDate?.getTime()) {
          cell.setValue(next.toISOString());
        }
      },
      [cell, initialTime, readOnly, selectedDate, withTime],
    ),
  );

  // A typed time is saved however the editor closes (Enter, Tab, a click elsewhere in the page),
  // except Escape, which discards it first.
  React.useEffect(() => {
    const wasEditing = wasEditingRef.current;
    wasEditingRef.current = isEditing;
    if (isEditing && !wasEditing) {
      timeRef.current = initialTime;
    } else if (!isEditing && wasEditing) {
      commit();
    }
  }, [commit, initialTime, isEditing]);

  const onSelect = React.useCallback(
    (date: Date | undefined) => {
      // With time, clicking the selected day again confirms a time change on that day.
      commit(withTime ? (date ?? selectedDate) : date);
      cell.table.stopEditing();
    },
    [cell, commit, selectedDate, withTime],
  );

  const onOpenChange = React.useCallback(
    (open: boolean, { reason }: { reason: string }) => {
      if (open) {
        return;
      }
      if (reason === "escape-key") {
        timeRef.current = initialTime;
      }
      cell.table.stopEditing();
    },
    [cell, initialTime],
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

  const onTimeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      // Keep the grid's keyboard handling (and the popover's own Escape) out of the input.
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        timeRef.current = initialTime;
        cell.table.stopEditing();
      } else if (event.key === "Enter") {
        event.preventDefault();
        commit();
        cell.table.stopEditing();
      } else if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        commit();
        cell.table.stopEditing({ direction: "tab" });
      }
    },
    [cell, commit, initialTime],
  );

  const onTimeChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    timeRef.current = event.currentTarget.value;
  }, []);

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onWrapperKeyDown}>
        <span data-slot="data-grid-cell-content">{formatDateForDisplay(value, { withTime })}</span>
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
          {withTime ? (
            <div className="flex items-center gap-2 border-t px-3 py-2">
              <Label htmlFor={timeInputId} className="font-normal text-muted-foreground">
                Time
              </Label>
              <Input
                id={timeInputId}
                type="time"
                defaultValue={initialTime}
                className="h-8 w-auto"
                onChange={onTimeChange}
                onKeyDown={onTimeKeyDown}
              />
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
};
