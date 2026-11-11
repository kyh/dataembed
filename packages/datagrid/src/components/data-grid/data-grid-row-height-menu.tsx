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
import { ROW_HEIGHTS } from "../../lib/data-grid-layout";
import type { SvgIcon } from "../../lib/data-grid-types";

const ROW_HEIGHT_ICONS: Record<RowHeight, SvgIcon> = {
  "extra-tall": ChevronsDownUpIcon,
  medium: EqualIcon,
  short: MinusIcon,
  tall: AlignVerticalSpaceAroundIcon,
};

interface DataGridRowHeightMenuProps<TData extends RowData> extends React.ComponentProps<
  typeof SelectContent
> {
  disabled?: boolean;
  table: Table<DataGridFeatures, TData>;
}

/** Row density picker: the row height of the grid's `view`, if it has one. */
export const DataGridRowHeightMenu = <TData extends RowData>({
  disabled,
  table,
  ...props
}: DataGridRowHeightMenuProps<TData>) => (
  <Subscribe source={table.atoms.rowHeight}>
    {(rowHeight) => (
      <Select<RowHeight>
        value={rowHeight}
        onValueChange={(next) => {
          if (next !== null) {
            table.setRowHeight(next);
          }
        }}
        disabled={disabled}
      >
        <SelectTrigger aria-label="Row height" className="[&>svg:last-child]:hidden">
          <SelectValue placeholder="Row height">
            {React.createElement(ROW_HEIGHT_ICONS[rowHeight])}
            {ROW_HEIGHTS[rowHeight].label}
          </SelectValue>
        </SelectTrigger>
        <SelectContent {...props}>
          <SelectGroup>
            {rowHeightSchema.options.map((option) => (
              <SelectItem key={option} value={option}>
                {React.createElement(ROW_HEIGHT_ICONS[option])}
                {ROW_HEIGHTS[option].label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    )}
  </Subscribe>
);
