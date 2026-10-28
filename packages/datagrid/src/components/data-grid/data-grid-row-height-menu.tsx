"use client";

import { rowHeightSchema } from "@repo/contract/crm/view-schema";
import type { RowHeight } from "@repo/contract/crm/view-schema";
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import {
  AlignVerticalSpaceAroundIcon,
  ChevronsDownUpIcon,
  EqualIcon,
  MinusIcon,
} from "lucide-react";
import * as React from "react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { SvgIcon } from "../../lib/data-grid-types";

const ROW_HEIGHTS: { icon: SvgIcon; label: string; value: RowHeight }[] = [
  { icon: MinusIcon, label: "Short", value: "short" },
  { icon: EqualIcon, label: "Medium", value: "medium" },
  { icon: AlignVerticalSpaceAroundIcon, label: "Tall", value: "tall" },
  { icon: ChevronsDownUpIcon, label: "Extra tall", value: "extra-tall" },
];

interface DataGridRowHeightMenuProps<TData extends RowData> extends React.ComponentProps<
  typeof SelectContent
> {
  disabled?: boolean;
  table: Table<DataGridFeatures, TData>;
}

/** Row density picker; controlled through `state.rowHeight` / `onRowHeightChange` if given. */
export const DataGridRowHeightMenu = <TData extends RowData>({
  disabled,
  table,
  ...props
}: DataGridRowHeightMenuProps<TData>) => {
  const onValueChange = React.useCallback(
    (value: string | null) => {
      const parsed = rowHeightSchema.safeParse(value);
      if (parsed.success) {
        table.setRowHeight(parsed.data);
      }
    },
    [table],
  );

  return (
    <Subscribe source={table.atoms.rowHeight}>
      {(rowHeight) => {
        const selected = ROW_HEIGHTS.find((option) => option.value === rowHeight) ?? ROW_HEIGHTS[0];
        return (
          <Select value={rowHeight} onValueChange={onValueChange} disabled={disabled}>
            <SelectTrigger aria-label="Row height" className="[&>svg:last-child]:hidden">
              <SelectValue placeholder="Row height">
                {selected ? React.createElement(selected.icon) : null}
                {selected?.label}
              </SelectValue>
            </SelectTrigger>
            <SelectContent {...props}>
              <SelectGroup>
                {ROW_HEIGHTS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {React.createElement(option.icon)}
                    {option.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        );
      }}
    </Subscribe>
  );
};
