"use client";

import type { Cell, RowData } from "@tanstack/react-table";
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

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { getEditEndForClose, getEditEndForTab } from "../../../lib/data-grid-edit";
import type { DataGridFeatures } from "../../../lib/data-grid-features";
import type { CellSelectOption, CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getOptionsCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { SelectOptionBadge, SelectOptionBadgeList } from "../select-option-badge";
import { coverAnchor, NO_OPTIONS } from "./editor-layout";

const preventPointerDown = (event: React.PointerEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

interface MultiSelectEditorProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  label: string;
  options: CellSelectOption[];
  storedValues: string[];
}

/**
 * The tag list and search of the open editor. It mounts with the popover, so every open starts
 * from the stored tags and an empty search. Each toggle writes at once.
 */
const MultiSelectEditor = <TData extends RowData>({
  cell,
  label,
  options,
  storedValues,
}: MultiSelectEditorProps<TData>) => {
  // A local copy so quick successive toggles build on each other before `data` catches up.
  const [values, setValues] = React.useState(storedValues);
  const [syncedValues, setSyncedValues] = React.useState(storedValues);
  if (syncedValues !== storedValues) {
    setSyncedValues(storedValues);
    setValues(storedValues);
  }
  const optionByValue = React.useMemo(
    () => new Map(options.map((option) => [option.value, option])),
    [options],
  );
  const [search, setSearch] = React.useState("");

  const write = React.useCallback(
    (next: string[]) => {
      setValues(next);
      cell.setValue(next);
    },
    [cell],
  );

  const onToggle = React.useCallback(
    (value: string) => {
      write(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
      setSearch("");
    },
    [values, write],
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
  );
};

/**
 * Tags edited in a searchable list; Backspace in the empty search removes the last tag. Each
 * toggle saves at once, so Escape keeps them. The cell shows the stored tags.
 */
export const MultiSelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus, rowHeight, width } = props;
  const rawValue = cell.getValue<CellValue>();
  const values = React.useMemo(() => getOptionsCellValue(rawValue), [rawValue]);
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "multi-select" ? cellOpts.options : NO_OPTIONS;
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const label = getColumnLabel(cell.column);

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

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef}>
        <SelectOptionBadgeList
          options={options}
          rowHeight={rowHeight}
          values={values}
          width={width}
        />
      </DataGridCellWrapper>
      <Popover open={focus.kind === "editing"} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={label}
          data-grid-cell-editor=""
          anchor={wrapperRef}
          align="start"
          sideOffset={coverAnchor}
          className="w-75 gap-0 rounded-none p-0"
          onKeyDown={onEditorKeyDown}
        >
          <MultiSelectEditor cell={cell} label={label} options={options} storedValues={values} />
        </PopoverContent>
      </Popover>
    </>
  );
};
