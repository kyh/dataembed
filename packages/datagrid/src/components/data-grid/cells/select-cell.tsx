"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
} from "@repo/ui/components/select";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { COMMIT, getEditEndForClose, getEditEndForTab } from "../../../lib/data-grid-edit";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getOptionCellValue, getOptionIndex } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { OptionBadge, SelectOptionBadge } from "../select-option-badge";
import { CELL_PADDING, NO_OPTIONS } from "./editor-layout";

/** One option picked from a list: a pick saves at once and ends the edit. */
export const SelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const isEditing = focus.kind === "editing";
  const value = getOptionCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "select" ? cellOpts.options : NO_OPTIONS;
  const option = value === null ? undefined : getOptionIndex(options).get(value);

  const onValueChange = React.useCallback(
    (next: string | null) => {
      cell.endEdit(next === null ? COMMIT : { kind: "pick", value: next });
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

  const onFinalFocus = React.useCallback(() => {
    const wrapper = wrapperRef.current;
    // Keyboard navigation already moved focus elsewhere in the grid; don't pull it back.
    if (wrapper?.closest('[role="grid"]')?.contains(document.activeElement)) {
      return false;
    }
    return wrapper;
  }, []);

  // The select's keys reach the wrapper through React's portal bubbling.
  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const end = isEditing ? getEditEndForTab(event.nativeEvent) : null;
      if (end) {
        event.preventDefault();
        cell.endEdit(end);
      }
    },
    [cell, isEditing],
  );

  const badge =
    value === null ? null : (
      <OptionBadge data-slot="data-grid-cell-content" option={option} value={value} />
    );

  return (
    <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onWrapperKeyDown}>
      {isEditing ? (
        <Select value={value} onValueChange={onValueChange} open onOpenChange={onOpenChange}>
          <SelectTrigger className="size-full items-start border-none p-0 shadow-none focus-visible:ring-0 dark:bg-transparent [&>svg]:hidden">
            {badge}
          </SelectTrigger>
          <SelectContent
            aria-label={getColumnLabel(cell.column)}
            data-grid-cell-editor=""
            alignItemWithTrigger={false}
            align="start"
            alignOffset={-CELL_PADDING}
            sideOffset={-CELL_PADDING}
            style={{ minWidth: `calc(var(--anchor-width) + ${CELL_PADDING * 2}px)` }}
            finalFocus={onFinalFocus}
          >
            <SelectGroup>
              {options.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  <SelectOptionBadge color={item.color}>{item.label}</SelectOptionBadge>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : (
        badge
      )}
    </DataGridCellWrapper>
  );
};
