"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Calendar } from "@repo/ui/components/calendar";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Popover, PopoverContent } from "@repo/ui/components/popover";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import {
  COMMIT,
  getEditEndForClose,
  getEditEndForKey,
  getEditEndForTab,
} from "../../../lib/data-grid-edit";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import {
  formatDateForDisplay,
  formatDateToString,
  formatTimeOfDay,
  getTimestampDraft,
  parseLocalDate,
} from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { CELL_PADDING } from "./editor-layout";

interface DateEditorProps {
  /** The stored value's instant (its day, for a calendar date). */
  current: Date | null;
  /** With time: what the editor would write (null: nothing changed). */
  onDraft: (next: string | null) => void;
  /** Date only: a day was picked, or the selected one deselected. */
  onPick: (day: Date | undefined) => void;
  onTimeKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  withTime: boolean;
}

/**
 * The calendar (and, with time, the time input) inside the open editor. It mounts with the
 * popover, so a picked day shows selected for this edit only. With time, picking a day keeps the
 * editor open and moves to the time input, and every change reports the draft.
 */
const DateEditor = ({ current, onDraft, onPick, onTimeKeyDown, withTime }: DateEditorProps) => {
  const initialTime = current ? formatTimeOfDay(current) : "";
  const [pickedDay, setPickedDay] = React.useState<Date | null>(null);
  const [time, setTime] = React.useState(initialTime);
  const timeInputRef = React.useRef<HTMLInputElement>(null);
  const timeInputId = React.useId();

  const reportDraft = React.useCallback(
    (day: Date | null, nextTime: string) =>
      onDraft(getTimestampDraft({ current, day, initialTime, now: new Date(), time: nextTime })),
    [current, initialTime, onDraft],
  );

  const onSelect = React.useCallback(
    (date: Date | undefined) => {
      if (!withTime) {
        onPick(date);
        return;
      }
      // Clicking the selected day again (which deselects it) keeps it.
      const day = date ?? pickedDay ?? current;
      setPickedDay(day);
      reportDraft(day, time);
      timeInputRef.current?.focus();
    },
    [current, onPick, pickedDay, reportDraft, time, withTime],
  );

  const onTimeChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextTime = event.currentTarget.value;
      setTime(nextTime);
      reportDraft(pickedDay, nextTime);
    },
    [pickedDay, reportDraft],
  );

  return (
    <>
      <Calendar
        autoFocus
        captionLayout="dropdown"
        mode="single"
        defaultMonth={current ?? undefined}
        selected={pickedDay ?? current ?? undefined}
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
 * both.
 */
export const DateCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const value = cell.getValue<CellValue>();
  const cellOpts = cell.column.columnDef.meta?.cell;
  const withTime = cellOpts?.variant === "date" && cellOpts.withTime === true;
  const current = React.useMemo(() => parseLocalDate(value), [value]);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  const onPick = React.useCallback(
    (day: Date | undefined) => {
      cell.endEdit(day ? { kind: "pick", value: formatDateToString(day) } : COMMIT);
    },
    [cell],
  );

  const onDraft = React.useCallback(
    (next: string | null) => {
      if (next === null) {
        cell.resetDraft();
      } else {
        cell.setDraft(next);
      }
    },
    [cell],
  );

  const onOpenChange = React.useCallback(
    (open: boolean, { reason }: { reason: string }) => {
      if (!open) {
        cell.endEdit(getEditEndForClose(reason));
      }
    },
    [cell],
  );

  // The popover isn't inside the cell wrapper, so it handles Tab itself.
  const onEditorKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const end = getEditEndForTab(event.nativeEvent);
      if (end) {
        event.preventDefault();
        cell.endEdit(end);
      }
    },
    [cell],
  );

  const onTimeKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      // Keep the grid's keyboard handling (and the popover's own Escape) out of the input.
      event.stopPropagation();
      // Shift+Tab goes back to the calendar.
      if (event.key === "Tab" && event.shiftKey) {
        return;
      }
      const end = getEditEndForKey(event.nativeEvent, "commit");
      if (end) {
        event.preventDefault();
        cell.endEdit(end);
      }
    },
    [cell],
  );

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef}>
        <span data-slot="data-grid-cell-content">{formatDateForDisplay(value, { withTime })}</span>
      </DataGridCellWrapper>
      <Popover open={focus.kind === "editing"} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={getColumnLabel(cell.column)}
          data-grid-cell-editor=""
          anchor={wrapperRef}
          align="start"
          alignOffset={-CELL_PADDING}
          className="w-auto gap-0 p-0"
          onKeyDown={onEditorKeyDown}
        >
          <DateEditor
            current={current}
            onDraft={onDraft}
            onPick={onPick}
            onTimeKeyDown={onTimeKeyDown}
            withTime={withTime}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
