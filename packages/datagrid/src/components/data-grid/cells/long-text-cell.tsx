"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Popover, PopoverContent } from "@repo/ui/components/popover";
import { Textarea } from "@repo/ui/components/textarea";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { insertTextAtSelection } from "../../../lib/data-grid-dom";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getTextCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper, stopEditingOnTab } from "../data-grid-cell-wrapper";
import { coverAnchor } from "./editor-layout";
import { useCellEditorKeys } from "./use-cell-editor-keys";
import { useEditSessionCommit } from "./use-edit-session-commit";

/** Multi-line text edited in a textarea popover over the cell. Ctrl/Cmd+Enter saves. */
export const LongTextCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = getTextCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // What the person typed this edit session; null until they type (or after Escape). Commits read
  // it rather than the textarea, which is gone once the popover has closed.
  const typedRef = React.useRef<string | null>(null);
  const wasEditingRef = React.useRef(isEditing);
  const label = getColumnLabel(cell.column);

  // Tab commits and moves focus, which also closes the popover (and would commit again).
  const commit = useEditSessionCommit(
    isEditing,
    React.useCallback(() => {
      const text = typedRef.current;
      typedRef.current = null;
      if (!readOnly && text !== null && text !== value) {
        cell.setValue(text === "" ? null : text);
      }
    }, [cell, readOnly, value]),
  );

  /** Escape: the edit closes without saving what was typed. */
  const discard = React.useCallback(() => {
    typedRef.current = null;
  }, []);

  const { onWrapperKeyDown, takePendingChar } = useCellEditorKeys({
    cellProps: props,
    commit,
    revert: discard,
  });

  // An edit can also end from outside the popover: a click outside the grid blurs the cell, which
  // closes the popover through `open` without calling `onOpenChange`. Commit the typed text then
  // too; sessions that already committed (Tab, Ctrl/Cmd+Enter, `onOpenChange`) are skipped.
  React.useEffect(() => {
    if (wasEditingRef.current && !isEditing) {
      commit();
    }
    wasEditingRef.current = isEditing;
  }, [commit, isEditing]);

  const onOpenChange = React.useCallback(
    (open: boolean) => {
      if (open) {
        return;
      }
      commit();
      cell.table.stopEditing();
    },
    [cell, commit],
  );

  const onInitialFocus = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return false;
    }
    typedRef.current = null;
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    const pendingChar = takePendingChar();
    if (pendingChar) {
      insertTextAtSelection(textarea, pendingChar);
      // Recorded here too, not only by the input event the insert fires.
      typedRef.current = textarea.value;
    }
    textarea.scrollTop = textarea.scrollHeight;
    return false;
  }, [takePendingChar]);

  const onTextareaKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        // Revert first: the popover's own Escape handling may still ask to close (and commit).
        discard();
        event.currentTarget.value = value;
        cell.table.stopEditing();
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        commit();
        cell.table.stopEditing();
      } else if (event.key === "Tab") {
        commit();
        stopEditingOnTab(cell, event);
      }
    },
    [cell, commit, discard, value],
  );

  const onTextareaChange = React.useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => {
    typedRef.current = event.currentTarget.value;
  }, []);

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef} onKeyDown={onWrapperKeyDown}>
        <span data-slot="data-grid-cell-content">{value}</span>
      </DataGridCellWrapper>
      <Popover open={isEditing} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={label}
          data-grid-cell-editor=""
          anchor={wrapperRef}
          align="start"
          side="bottom"
          sideOffset={coverAnchor}
          className="w-100 gap-0 rounded-none p-0"
          initialFocus={onInitialFocus}
        >
          <Textarea
            aria-label={label}
            placeholder="Enter text..."
            className="max-h-75 min-h-37.5 resize-none overflow-y-auto rounded-none border-0 shadow-none focus-visible:ring-1 focus-visible:ring-ring"
            ref={textareaRef}
            defaultValue={value}
            onChange={onTextareaChange}
            onKeyDown={onTextareaKeyDown}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
