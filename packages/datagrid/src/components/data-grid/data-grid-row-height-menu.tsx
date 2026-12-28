"use client";

import { rowHeightSchema } from "@repo/contract/view/view-schema";
import type { RowHeight } from "@repo/contract/view/view-schema";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Subscribe } from "@tanstack/react-table";
import type { RowData, Table } from "@tanstack/react-table";
import {
  AlignVerticalSpaceAroundIcon,
  ChevronsDownUpIcon,
  EqualIcon,
  MinusIcon,
  Rows3Icon,
} from "lucide-react";
import * as React from "react";

import type { DataGridFeatures } from "../../lib/data-grid-features.ts";
import { ROW_HEIGHTS } from "../../lib/data-grid-layout.ts";
import type { SvgIcon } from "../../lib/data-grid-types.ts";

const ROW_HEIGHT_ICONS: Record<RowHeight, SvgIcon> = {
  "extra-tall": ChevronsDownUpIcon,
  medium: EqualIcon,
  short: MinusIcon,
  tall: AlignVerticalSpaceAroundIcon,
};

/** Row density picker: the row height of the grid's `view`, if it has one. */
export const DataGridRowHeightMenu = <TData extends RowData>({
  table,
}: {
  table: Table<DataGridFeatures, TData>;
}) => (
  <Subscribe source={table.atoms.rowHeight}>
    {(rowHeight) => (
      <Select<RowHeight>
        value={rowHeight}
        onValueChange={(next) => {
          if (next !== null) {
            table.setRowHeight(next);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label="Row height"
          className="bg-transparent font-medium text-muted-foreground shadow-none hover:bg-fill-hover hover:text-foreground hover:shadow-none data-popup-open:bg-fill-hover data-popup-open:text-foreground data-popup-open:shadow-none [&>svg:last-child]:hidden"
        >
          <SelectValue placeholder="Row height">
            <Rows3Icon />
            <span className="max-sm:sr-only">Row height</span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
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
