"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
/* oxlint-disable jsx-a11y/role-supports-aria-props -- ARIA 1.2 lists aria-readonly as a gridcell property */

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { cn } from "cn";

import { VALUE_SEED } from "../../lib/data-grid-edit";
import type { EditSeed } from "../../lib/data-grid-edit";
import type { DataGridCellProps } from "../../lib/data-grid-types";

type DataGridCellWrapperProps<TData extends RowData> = DataGridCellProps<TData> &
  React.ComponentProps<"div">;

/** Whether a key press types a character (not a Ctrl/Cmd shortcut). */
const getIsPrintableKey = (event: React.KeyboardEvent): boolean =>
  event.key.length === 1 && !event.ctrlKey && !event.metaKey;

const getIsEditKey = (event: React.KeyboardEvent): boolean =>
  event.key === "F2" || event.key === "Enter" || event.key === " " || getIsPrintableKey(event);

/**
 * The focusable `gridcell` every data cell renders in: focus ring, selection highlight, line
 * clamping per row height, and "start editing" on Enter/F2/typing. While the cell edits, its
 * editor handles its own keys.
 */
export const DataGridCellWrapper = <TData extends RowData>({
  cell,
  columnIndex,
  focus,
  isSelected,
  readOnly,
  rowHeight,
  // Pulled out so it doesn't render as an attribute.
  width: _width,
  onKeyDown: onKeyDownProp,
  className,
  ref,
  ...props
}: DataGridCellWrapperProps<TData>) => {
  const isEditing = focus.kind === "editing";
  const isFocused = focus.kind === "focused";

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDownProp?.(event);
      if (event.defaultPrevented || !isFocused || !getIsEditKey(event)) {
        return;
      }
      const seed: EditSeed = getIsPrintableKey(event)
        ? { char: event.key, kind: "typed" }
        : VALUE_SEED;
      // A read-only cell, or one without an editor, refuses and leaves the key to the grid.
      if (cell.startEdit(seed).kind === "started") {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [cell, isFocused, onKeyDownProp],
  );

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
        "size-full px-2 py-1.5 text-start text-sm outline-none has-data-[slot=checkbox]:pt-2.5",
        {
          "**:data-[slot=data-grid-cell-content]:line-clamp-1": !isEditing && rowHeight === "short",
          "**:data-[slot=data-grid-cell-content]:line-clamp-2":
            !isEditing && rowHeight === "medium",
          "**:data-[slot=data-grid-cell-content]:line-clamp-3": !isEditing && rowHeight === "tall",
          "**:data-[slot=data-grid-cell-content]:line-clamp-4":
            !isEditing && rowHeight === "extra-tall",
          "bg-primary/10": isSelected && !isEditing,
          "cursor-default": !isEditing,
          "ring-1 ring-ring ring-inset": focus.kind !== "none",
        },
        className,
      )}
      onKeyDown={onKeyDown}
    />
  );
};
