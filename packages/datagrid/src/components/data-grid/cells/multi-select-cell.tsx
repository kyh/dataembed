"use client";

import type { RowData } from "@tanstack/react-table";
import { XIcon } from "lucide-react";
import * as React from "react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@repo/ui/components/command";
import { Popover, PopoverContent } from "@repo/ui/components/popover";

import { useBadgeOverflow } from "../../../hooks/use-badge-overflow";
import { getColumnLabel } from "../../../lib/data-grid-columns";
import { getLineCount } from "../../../lib/data-grid-layout";
import type { CellSelectOption, CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getOptionsCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { SelectOptionBadge } from "../select-option-badge";

const NO_OPTIONS: CellSelectOption[] = [];

/** Overlap the cell: the editor's top edge sits on the cell's top edge. */
const coverAnchor = ({ anchor }: { anchor: { height: number } }) => -anchor.height;

const preventPointerDown = (event: React.PointerEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/** Tags edited in a searchable list; Backspace in the empty search removes the last tag. */
export const MultiSelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly, rowHeight, width } = props;
  const rawValue = cell.getValue<CellValue>();
  const cellValues = React.useMemo(() => getOptionsCellValue(rawValue), [rawValue]);
  // A local draft so quick successive toggles build on each other before `data` catches up.
  const [values, setValues] = React.useState(cellValues);
  const [syncedValues, setSyncedValues] = React.useState(cellValues);
  if (syncedValues !== cellValues) {
    setSyncedValues(cellValues);
    setValues(cellValues);
  }
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "multi-select" ? cellOpts.options : NO_OPTIONS;
  const optionByValue = React.useMemo(
    () => new Map(options.map((option) => [option.value, option])),
    [options],
  );
  const [search, setSearch] = React.useState("");
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const label = getColumnLabel(cell.column);

  const labels = React.useMemo(
    () => values.map((value) => optionByValue.get(value)?.label ?? value),
    [optionByValue, values],
  );
  const { hiddenCount, visibleLabels } = useBadgeOverflow({
    containerWidth: width,
    labels,
    lineCount: getLineCount(rowHeight),
  });

  const write = React.useCallback(
    (next: string[]) => {
      if (!readOnly) {
        setValues(next);
        cell.setValue(next);
      }
    },
    [cell, readOnly],
  );

  const onToggle = React.useCallback(
    (value: string) => {
      write(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
      setSearch("");
    },
    [values, write],
  );

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (!open) {
        setSearch("");
        cell.table.stopEditing();
      }
    },
    [cell],
  );

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (isEditing && event.key === "Tab") {
        event.preventDefault();
        setSearch("");
        cell.table.stopEditing({ direction: event.shiftKey ? "shift+tab" : "tab" });
      }
    },
    [cell, isEditing],
  );

  const onInputKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Backspace" && search === "" && values.length > 0) {
        event.preventDefault();
        write(values.slice(0, -1));
      }
    },
    [search, values, write],
  );

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onWrapperKeyDown}>
        {values.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 overflow-hidden">
            {visibleLabels.map((visibleLabel, index) => (
              <SelectOptionBadge
                key={values[index]}
                color={optionByValue.get(values[index] ?? "")?.color}
              >
                {visibleLabel}
              </SelectOptionBadge>
            ))}
            {hiddenCount > 0 && (
              <SelectOptionBadge className="text-muted-foreground">
                +{hiddenCount}
              </SelectOptionBadge>
            )}
          </div>
        ) : null}
      </DataGridCellWrapper>
      <Popover open={isEditing} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={label}
          data-grid-cell-editor=""
          anchor={wrapperRef}
          align="start"
          sideOffset={coverAnchor}
          className="w-75 gap-0 rounded-none p-0"
        >
          <Command>
            <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5">
              {values.map((value) => {
                const option = optionByValue.get(value);
                const optionLabel = option?.label ?? value;
                return (
                  <SelectOptionBadge key={value} color={option?.color} className="gap-1">
                    {optionLabel}
                    <button
                      type="button"
                      aria-label={`Remove ${optionLabel}`}
                      onClick={() => onToggle(value)}
                      onPointerDown={preventPointerDown}
                    >
                      <XIcon className="size-3" />
                    </button>
                  </SelectOptionBadge>
                );
              })}
            </div>
            <CommandInput
              aria-label={`Search ${label}`}
              autoFocus
              value={search}
              onValueChange={setSearch}
              onKeyDown={onInputKeyDown}
              placeholder="Search..."
            />
            <CommandList>
              <CommandEmpty>No options found.</CommandEmpty>
              <CommandGroup>
                {options.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.label}
                    data-checked={values.includes(option.value)}
                    onSelect={() => onToggle(option.value)}
                  >
                    <SelectOptionBadge color={option.color}>{option.label}</SelectOptionBadge>
                  </CommandItem>
                ))}
              </CommandGroup>
              {values.length > 0 && (
                <>
                  <CommandSeparator />
                  <CommandGroup>
                    <CommandItem
                      onSelect={() => write([])}
                      className="justify-center text-muted-foreground"
                    >
                      Clear all
                    </CommandItem>
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </>
  );
};
