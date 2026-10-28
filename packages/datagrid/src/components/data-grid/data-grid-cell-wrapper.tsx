"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- virtualized rows are absolutely positioned divs, so the ARIA grid can't use <table> elements */
/* oxlint-disable jsx-a11y/role-supports-aria-props -- ARIA 1.2 lists aria-readonly as a gridcell property */

import type { Cell, RowData } from "@tanstack/react-table";
import * as React from "react";

import { cn } from "cn";

import type { DataGridFeatures } from "../../lib/data-grid-features";
import type { DataGridCellProps } from "../../lib/data-grid-types";

type DataGridCellWrapperProps<TData extends RowData> = DataGridCellProps<TData> &
  React.ComponentProps<"div">;

/** Whether a key press types a character (not a Ctrl/Cmd shortcut). */
export const getIsPrintableKey = (event: React.KeyboardEvent): boolean =>
  event.key.length === 1 && !event.ctrlKey && !event.metaKey;

/** Whether a key press on a focused cell should start editing it. */
export const getIsEditKey = (event: React.KeyboardEvent): boolean =>
  event.key === "F2" || event.key === "Enter" || event.key === " " || getIsPrintableKey(event);

/** Tab / Shift+Tab in an open editor: end the edit and move to the next / previous cell. */
export const stopEditingOnTab = <TData extends RowData>(
  cell: Cell<DataGridFeatures, TData>,
  event: React.KeyboardEvent,
): void => {
  event.preventDefault();
  cell.table.stopEditing({ direction: event.shiftKey ? "shift+tab" : "tab" });
};

/** Search-match and selection backgrounds, shared by the cell and its scroll preview. */
export const getCellHighlightClassName = ({
  isActiveSearchMatch,
  isSearchMatch,
  isSelected,
}: Pick<DataGridCellProps<RowData>, "isActiveSearchMatch" | "isSearchMatch" | "isSelected">) =>
  cn({
    "bg-orange-200 dark:bg-orange-900/50": isActiveSearchMatch,
    "bg-primary/10": isSelected,
    "bg-yellow-100 dark:bg-yellow-900/30": isSearchMatch && !isActiveSearchMatch,
  });

/**
 * The focusable `gridcell` every data cell renders in: focus ring, selection and search
 * highlights, line clamping per row height, and "start editing" on Enter/F2/typing.
 */
export const DataGridCellWrapper = <TData extends RowData>({
  cell,
  columnIndex,
  isEditing,
  isFocused,
  isSelected,
  isSearchMatch,
  isActiveSearchMatch,
  readOnly,
  rowHeight,
  // Pulled out so it doesn't render as an attribute.
  width: _width,
  onKeyDown: onKeyDownProp,
  className,
  ref,
  ...props
}: DataGridCellWrapperProps<TData>) => {
  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      onKeyDownProp?.(event);
      if (event.defaultPrevented || !isFocused || isEditing || readOnly || !getIsEditKey(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      cell.startEditing();
    },
    [cell, onKeyDownProp, isFocused, isEditing, readOnly],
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
      data-focused={isFocused ? "" : undefined}
      data-selected={isSelected ? "" : undefined}
      tabIndex={isFocused && !isEditing ? 0 : -1}
      className={cn(
        "size-full px-2 py-1.5 text-start text-sm outline-none has-data-[slot=checkbox]:pt-2.5",
        getCellHighlightClassName({
          isActiveSearchMatch,
          isSearchMatch,
          isSelected: isSelected && !isEditing,
        }),
        {
          "**:data-[slot=data-grid-cell-content]:line-clamp-1": !isEditing && rowHeight === "short",
          "**:data-[slot=data-grid-cell-content]:line-clamp-2":
            !isEditing && rowHeight === "medium",
          "**:data-[slot=data-grid-cell-content]:line-clamp-3": !isEditing && rowHeight === "tall",
          "**:data-[slot=data-grid-cell-content]:line-clamp-4":
            !isEditing && rowHeight === "extra-tall",
          "cursor-default": !isEditing,
          "ring-1 ring-ring ring-inset": isFocused,
        },
        className,
      )}
      onKeyDown={onKeyDown}
    />
  );
};
