"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
/* oxlint-disable jsx-a11y/role-supports-aria-props -- ARIA 1.2 lists aria-readonly as a gridcell property */

import type { RowData } from "@tanstack/react-table";
import { cn } from "cn";
import type * as React from "react";

import { VALUE_SEED } from "../../lib/data-grid-edit.ts";
import type { EditSeed } from "../../lib/data-grid-edit.ts";
import { CELL_CONTENT_CLAMP } from "../../lib/data-grid-layout.ts";
import type { DataGridCellProps } from "../../lib/data-grid-types.ts";

type DataGridCellWrapperProps<TData extends RowData> = DataGridCellProps<TData> &
  React.ComponentProps<"div">;

const getIsPrintableKey = (event: React.KeyboardEvent) =>
  event.key.length === 1 && !event.ctrlKey && !event.metaKey;

const getIsEditKey = (event: React.KeyboardEvent) =>
  event.key === "F2" || event.key === "Enter" || event.key === " " || getIsPrintableKey(event);

/**
 * The focusable `gridcell` every data cell renders in: focus ring, selection highlight, line
 * clamping per row height, "start editing" on Enter/F2/typing, and Space to peek at the value when
 * the grid offers it (`onCellPeek`). While the cell edits, its
 * editor handles its own keys.
 */
export const DataGridCellWrapper = <TData extends RowData>({
  cell,
  columnIndex,
  focus,
  isSelected,
  readOnly,
  rowHeight,
  width: _width,
  onKeyDown: onKeyDownProp,
  className,
  ref,
  ...props
}: DataGridCellWrapperProps<TData>) => {
  const isEditing = focus.kind === "editing";
  const isFocused = focus.kind === "focused";

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDownProp?.(event);

    if (event.defaultPrevented || !isFocused || !getIsEditKey(event)) {
      return;
    }

    const { onCellPeek } = cell.getContext().table.options;

    if (event.key === " " && onCellPeek) {
      event.preventDefault();
      event.stopPropagation();
      onCellPeek({ columnId: cell.column.id, rowId: cell.row.id });

      return;
    }

    const seed: EditSeed = getIsPrintableKey(event)
      ? { char: event.key, kind: "typed" }
      : VALUE_SEED;

    if (cell.startEdit(seed).kind === "started") {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div
      role="gridcell"
      aria-colindex={columnIndex + 1}
      aria-selected={isSelected}
      aria-readonly={readOnly || undefined}
      {...props}
      ref={ref}
      data-slot="data-grid-cell-wrapper"
      data-row-id={cell.row.id}
      data-column-id={cell.column.id}
      data-editing={isEditing ? "" : undefined}
      data-focused={focus.kind === "none" ? undefined : ""}
      data-selected={isSelected ? "" : undefined}
      tabIndex={isFocused ? 0 : -1}
      className={cn(
        "size-full px-3 py-2 text-start text-(length:--ui-text) outline-none has-data-[slot=checkbox]:pt-2.5",
        !isEditing && CELL_CONTENT_CLAMP[rowHeight],
        {
          "bg-primary/10": isSelected && !isEditing,
          "cursor-default": !isEditing,
          "ring-1 ring-ring ring-inset":
            focus.kind !== "none" && cell.column.columnDef.enableCellSelection !== false,
        },
        className,
      )}
      onKeyDown={onKeyDown}
    />
  );
};
