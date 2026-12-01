import type { Cell, RowData } from "@tanstack/react-table";
import type * as React from "react";

import { getEditEndForClose, getEditEndForTab } from "../../../lib/data-grid-edit.ts";
import type { DataGridFeatures } from "../../../lib/data-grid-features.ts";

/**
 * How a popover editor ends its cell's edit: any close but Escape commits, and Tab / Shift+Tab
 * commit and move. The popup isn't inside the cell wrapper, so it handles Tab itself; a Tab that
 * ends no edit is left to the grid.
 */
export const getPopoverEditEnds = <TData extends RowData>(cell: Cell<DataGridFeatures, TData>) => {
  const onOpenChange = (open: boolean, { reason }: { reason: string }) => {
    if (!open) {
      cell.endEdit(getEditEndForClose(reason));
    }
  };

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    const end = getEditEndForTab(event.nativeEvent);

    if (end && cell.endEdit(end).kind !== "refused") {
      event.preventDefault();
    }
  };

  return { onOpenChange, onTabKeyDown };
};
