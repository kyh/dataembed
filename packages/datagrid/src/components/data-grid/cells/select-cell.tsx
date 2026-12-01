"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
} from "@repo/ui/components/select";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns.ts";
import { COMMIT } from "../../../lib/data-grid-edit.ts";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types.ts";
import { getOptionCellValue, getOptionIndex } from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";
import { OptionBadge, SelectOptionBadge } from "../select-option-badge.tsx";
import { CELL_BLOCK_PADDING, CELL_PADDING, NO_OPTIONS } from "./editor-layout.ts";
import { getPopoverEditEnds } from "./popover-edit-ends.ts";

/** One option picked from a list: a pick saves at once and ends the edit. */
export const SelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const isEditing = focus.kind === "editing";
  const value = getOptionCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "select" ? cellOpts.options : NO_OPTIONS;
  const option = value === null ? undefined : getOptionIndex(options).get(value);

  const onValueChange = (next: string | null) => {
    cell.endEdit(next === null ? COMMIT : { kind: "pick", value: next });
  };

  const { onOpenChange, onTabKeyDown } = getPopoverEditEnds(cell);

  const onFinalFocus = React.useCallback(() => {
    const wrapper = wrapperRef.current;

    if (wrapper?.closest('[role="grid"]')?.contains(document.activeElement) === true) {
      return false;
    }

    return wrapper;
  }, []);

  const badge =
    value === null ? null : (
      <OptionBadge data-slot="data-grid-cell-content" option={option} value={value} />
    );

  return (
    <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onTabKeyDown}>
      {isEditing ? (
        <Select value={value} onValueChange={onValueChange} open onOpenChange={onOpenChange}>
          <SelectTrigger className="size-full items-start border-none p-0 shadow-none focus-visible:ring-0 dark:bg-transparent [&>svg]:hidden">
            {badge}
          </SelectTrigger>
          <SelectContent
            aria-label={getColumnLabel(cell.column)}
            alignItemWithTrigger={false}
            align="start"
            alignOffset={-CELL_PADDING}
            sideOffset={-CELL_BLOCK_PADDING}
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
