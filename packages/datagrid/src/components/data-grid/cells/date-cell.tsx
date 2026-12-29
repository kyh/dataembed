"use client";

import { Calendar } from "@repo/ui/components/calendar";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Popover, PopoverContent } from "@repo/ui/components/popover";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns.ts";
import { COMMIT, getEditEndForKey } from "../../../lib/data-grid-edit.ts";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types.ts";
import {
  formatDateForDisplay,
  formatDateToString,
  formatTimeOfDay,
  getTimestampDraft,
  parseLocalDate,
} from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";
import { CELL_PADDING } from "./editor-layout.ts";
import { getPopoverEditEnds } from "./popover-edit-ends.ts";

interface DateEditorProps {
  current: Date | null;
  onDraft: (next: string | null) => void;
  onPick: (day: Date | undefined) => void;
  onTimeKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  withTime: boolean;
}

const DateEditor = ({ current, onDraft, onPick, onTimeKeyDown, withTime }: DateEditorProps) => {
  const initialTime = current ? formatTimeOfDay(current) : "";
  const [pickedDay, setPickedDay] = React.useState<Date | null>(null);
  const [time, setTime] = React.useState(initialTime);
  const timeInputRef = React.useRef<HTMLInputElement>(null);
  const timeInputId = React.useId();

  const reportDraft = (day: Date | null, nextTime: string) => {
    onDraft(getTimestampDraft({ current, day, initialTime, now: new Date(), time: nextTime }));
  };

  const onSelect = (date: Date | undefined) => {
    if (!withTime) {
      onPick(date);

      return;
    }

    const day = date ?? pickedDay ?? current;
    setPickedDay(day);
    reportDraft(day, time);
    timeInputRef.current?.focus();
  };

  const onTimeChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextTime = event.currentTarget.value;
    setTime(nextTime);
    reportDraft(pickedDay, nextTime);
  };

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
          <Label htmlFor={timeInputId} variant="option">
            <span className="text-muted-foreground">Time</span>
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

  const onPick = (day: Date | undefined) => {
    cell.endEdit(day ? { kind: "pick", value: formatDateToString(day) } : COMMIT);
  };

  const onDraft = (next: string | null) => {
    if (next === null) {
      cell.resetDraft();
    } else {
      cell.setDraft(next);
    }
  };

  const { onOpenChange, onTabKeyDown } = getPopoverEditEnds(cell);

  const onTimeKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();

    if (event.key === "Tab" && event.shiftKey) {
      return;
    }

    const end = getEditEndForKey(event.nativeEvent, "commit");

    if (end) {
      event.preventDefault();
      cell.endEdit(end);
    }
  };

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef}>
        <span data-slot="data-grid-cell-content">{formatDateForDisplay(value, { withTime })}</span>
      </DataGridCellWrapper>
      <Popover open={focus.kind === "editing"} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={getColumnLabel(cell.column)}
          anchor={wrapperRef}
          align="start"
          alignOffset={-CELL_PADDING}
          padding="none"
          className="w-auto gap-0"
          onKeyDown={onTabKeyDown}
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
