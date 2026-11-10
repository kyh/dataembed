"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { Popover, PopoverContent } from "@repo/ui/components/popover";
import { Textarea } from "@repo/ui/components/textarea";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { insertTextAtSelection } from "../../../lib/data-grid-dom";
import { getEditEndForClose, getEditEndForKey } from "../../../lib/data-grid-edit";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getTextCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { coverAnchor } from "./editor-layout";

const parseText = (text: string) => (text === "" ? null : text);

/**
 * Multi-line text edited in a textarea popover over the cell. Ctrl/Cmd+Enter saves, and so does
 * any close but Escape (Tab, a click elsewhere).
 */
export const LongTextCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const value = getTextCellValue(cell.getValue<CellValue>());
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const label = getColumnLabel(cell.column);
  const isEditing = focus.kind === "editing";
  const draft = isEditing ? cell.getEditSession()?.draft : undefined;

  const onOpenChange = React.useCallback(
    (open: boolean, { reason }: { reason: string }) => {
      if (!open) {
        cell.endEdit(getEditEndForClose(reason));
      }
    },
    [cell],
  );

  const onInitialFocus = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return false;
    }
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    const session = cell.getEditSession();
    if (session?.seed.kind === "typed" && session.draft.kind !== "value") {
      insertTextAtSelection(textarea, session.seed.char);
      // The insert may not reach onChange, and the typed character is the edit.
      cell.setDraft(parseText(textarea.value));
    }
    textarea.scrollTop = textarea.scrollHeight;
    return false;
  }, [cell]);

  const onTextareaKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      event.stopPropagation();
      const end = getEditEndForKey(event.nativeEvent, "mod-commit");
      if (end) {
        event.preventDefault();
        cell.endEdit(end);
      }
    },
    [cell],
  );

  const onTextareaChange = React.useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      cell.setDraft(parseText(event.currentTarget.value));
    },
    [cell],
  );

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef}>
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
            defaultValue={draft?.kind === "value" ? getTextCellValue(draft.value) : value}
            onChange={onTextareaChange}
            onKeyDown={onTextareaKeyDown}
          />
        </PopoverContent>
      </Popover>
    </>
  );
};
