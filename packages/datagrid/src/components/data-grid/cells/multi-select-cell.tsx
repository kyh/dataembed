"use client";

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
import type { Cell, RowData } from "@tanstack/react-table";
import { XIcon } from "lucide-react";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns.ts";
import { getEditEndForKey } from "../../../lib/data-grid-edit.ts";
import type { EditSeed } from "../../../lib/data-grid-edit.ts";
import type { DataGridFeatures } from "../../../lib/data-grid-features.ts";
import type {
  CellSelectOption,
  CellValue,
  DataGridCellProps,
} from "../../../lib/data-grid-types.ts";
import { getOptionIndex, getOptionsCellValue } from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";
import { SelectOptionBadge, SelectOptionBadgeList } from "../select-option-badge.tsx";
import { coverAnchor, NO_OPTIONS } from "./editor-layout.ts";
import { getPopoverEditEnds } from "./popover-edit-ends.ts";

const preventPointerDown = (event: React.PointerEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

interface MultiSelectEditorProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  label: string;
  options: CellSelectOption[];
  seed: EditSeed | null;
  storedValues: string[];
}

const MultiSelectEditor = <TData extends RowData>({
  cell,
  label,
  options,
  seed,
  storedValues,
}: MultiSelectEditorProps<TData>) => {
  const sessionValues = () => {
    const draft = cell.getEditSession()?.draft;

    return draft?.kind === "value" ? getOptionsCellValue(draft.value) : storedValues;
  };

  const [seededFor, setSeededFor] = React.useState(seed);
  const [values, setValues] = React.useState(sessionValues);
  const [search, setSearch] = React.useState("");

  if (seed !== null && seed !== seededFor) {
    setSeededFor(seed);
    setValues(sessionValues());
    setSearch("");
  }

  const optionByValue = getOptionIndex(options);

  const draftValues = (next: string[]) => {
    setValues(next);
    cell.setDraft(next);
  };

  const onToggle = (value: string) => {
    draftValues(
      values.includes(value) ? values.filter((item) => item !== value) : [...values, value],
    );
    setSearch("");
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const end = getEditEndForKey(event.nativeEvent, "mod-commit");

    if (end) {
      event.preventDefault();
      event.stopPropagation();
      cell.endEdit(end);

      return;
    }

    if (event.key === "Backspace" && search === "" && values.length > 0) {
      event.preventDefault();
      draftValues(values.slice(0, -1));
    }
  };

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
                onClick={() => {
                  onToggle(value);
                }}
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
        placeholder="Search…"
      />
      <CommandList>
        <CommandEmpty>No options found.</CommandEmpty>
        <CommandGroup>
          {options.map((option) => (
            <CommandItem
              key={option.value}
              value={option.label}
              data-checked={values.includes(option.value)}
              onSelect={() => {
                onToggle(option.value);
              }}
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
                onSelect={() => {
                  draftValues([]);
                }}
                className="justify-center"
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
 * Tags edited in a searchable list; Backspace in the empty search removes the last tag. The
 * toggles are saved together when the editor closes (Ctrl/Cmd+Enter, Tab, a click elsewhere);
 * Escape discards them. The cell shows the stored tags.
 */
export const MultiSelectCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus, rowHeight, width } = props;
  const rawValue = cell.getValue<CellValue>();
  const values = React.useMemo(() => getOptionsCellValue(rawValue), [rawValue]);
  const cellOpts = cell.column.columnDef.meta?.cell;
  const options = cellOpts?.variant === "multi-select" ? cellOpts.options : NO_OPTIONS;
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const label = getColumnLabel(cell.column);

  const { onOpenChange, onTabKeyDown } = getPopoverEditEnds(cell);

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
          anchor={wrapperRef}
          align="start"
          sideOffset={coverAnchor}
          variant="cell"
          padding="none"
          className="w-75 gap-0"
          onKeyDown={onTabKeyDown}
        >
          <MultiSelectEditor
            cell={cell}
            label={label}
            options={options}
            seed={focus.kind === "editing" ? focus.seed : null}
            storedValues={values}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
