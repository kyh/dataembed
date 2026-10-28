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
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getOptionCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper, stopEditingOnTab } from "../data-grid-cell-wrapper";
import { OptionBadge, SelectOptionBadge } from "../select-option-badge";
import { CELL_PADDING, NO_OPTIONS } from "./editor-layout";

export const SelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = getOptionCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "select" ? cellOpts.options : NO_OPTIONS;
  const option = options.find((item) => item.value === value);

  const onValueChange = React.useCallback(
    (next: string | null) => {
      if (next !== null && !readOnly) {
        cell.setValue(next);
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

  const onFinalFocus = React.useCallback(() => {
    const wrapper = wrapperRef.current;
    // Keyboard navigation already moved focus elsewhere in the grid; don't pull it back.
    if (wrapper?.closest('[role="grid"]')?.contains(document.activeElement)) {
      return false;
    }
    return wrapper;
  }, []);

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (isEditing && event.key === "Tab") {
        stopEditingOnTab(cell, event);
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
