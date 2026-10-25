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

interface DateEditorProps {
  /** The value's day, shown selected until another is picked. */
  initialDay: Date | undefined;
  initialTime: string;
  /** A day was picked (`withTime`: kept until the editor closes; otherwise saved at once). */
  onPick: (day: Date | undefined) => void;
  onTimeChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onTimeKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  withTime: boolean;
}

/**
 * The calendar (and, with time, the time input) inside the open editor. It mounts with the
 * popover, so a picked day shows selected for this edit only. With time, picking a day keeps the
 * editor open and moves to the time input.
 */
const DateEditor = ({
  initialDay,
  initialTime,
  onPick,
  onTimeChange,
  onTimeKeyDown,
  withTime,
}: DateEditorProps) => {
  const [day, setDay] = React.useState(initialDay);
  const timeInputRef = React.useRef<HTMLInputElement>(null);
  const timeInputId = React.useId();

  const onSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!withTime) {
        onPick(date);
        return;
      }
      // Clicking the selected day again (which deselects it) keeps it.
      const picked = date ?? day;
      setDay(picked);
      onPick(picked);
      timeInputRef.current?.focus();
    },
    [day, onPick, withTime],
  );

  return (
    <>
      <Calendar
        autoFocus
        captionLayout="dropdown"
        mode="single"
        defaultMonth={initialDay}
        selected={day}
        onSelect={onSelect}
      />
      {withTime ? (
        <div className="flex items-center gap-2 border-t px-3 py-2">
          <Label htmlFor={timeInputId} className="font-normal text-muted-foreground">
            Time
          </Label>
          <Input
            ref={timeInputRef}
            id={timeInputId}
            type="time"
            defaultValue={initialTime}
            className="h-8 w-auto"
            onChange={onTimeChange}
            onKeyDown={onTimeKeyDown}
          />
        </div>
      ) : null}
    </>
  );
};

/**
 * A calendar date (`YYYY-MM-DD`); ISO timestamps display in the viewer's local date. Picking a
 * day saves it. With `withTime` it is a timestamp: it shows the local date and time, edits with a
 * time input under the calendar, and writes an ISO instant. Picking a day keeps the editor open
 * and moves to the time; the day and time are saved together when the editor closes (Enter,
 * Tab, a click elsewhere), keeping the time of day unless a new one was typed. Escape discards
 * both. Every edit writes at most once.
 */
export const DateCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = cell.getValue<CellValue>();
  const cellOpts = cell.column.columnDef.meta?.cell;
  const withTime = cellOpts?.variant === "date" && cellOpts.withTime === true;
  const selectedDate = React.useMemo(() => parseLocalDate(value) ?? undefined, [value]);
  const initialTime = selectedDate ? formatTimeOfDay(selectedDate) : "";
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  // The editor's day and time; they outlive its inputs, which unmount when it closes.
  const dayRef = React.useRef<Date | null>(null);
  const timeRef = React.useRef(initialTime);
  const wasEditingRef = React.useRef(false);

  /** Date only: writes the picked `day`. With time: writes the editor's day and time, if changed. */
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
        const target =
          dayRef.current ?? (time === initialTime ? undefined : (selectedDate ?? new Date()));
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

  /** Escape: the edit closes without saving what was picked or typed. */
  const discard = React.useCallback(() => {
    dayRef.current = null;
    timeRef.current = initialTime;
  }, [initialTime]);

  // A timestamp's day and time are saved however the editor closes (Enter, Tab, a click
  // elsewhere in the page), except Escape, which discards them first.
  React.useEffect(() => {
    const wasEditing = wasEditingRef.current;
    wasEditingRef.current = isEditing;
    if (isEditing && !wasEditing) {
      dayRef.current = null;
      timeRef.current = initialTime;
    } else if (!isEditing && wasEditing && withTime) {
      commit();
    }
  }, [commit, initialTime, isEditing, withTime]);

  const onPick = React.useCallback(
    (day: Date | undefined) => {
      if (withTime) {
        dayRef.current = day ?? null;
        return;
      }
      commit(day);
      cell.table.stopEditing();
    },
    [cell, commit, withTime],
  );

  const onOpenChange = React.useCallback(
    (open: boolean, { reason }: { reason: string }) => {
      if (open) {
        return;
      }
      if (reason === "escape-key") {
        discard();
      }
      cell.table.stopEditing();
    },
    [cell, discard],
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
        discard();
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
    [cell, commit, discard],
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
          <DateEditor
            initialDay={selectedDate}
            initialTime={initialTime}
            onPick={onPick}
            onTimeChange={onTimeChange}
            onTimeKeyDown={onTimeKeyDown}
            withTime={withTime}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
