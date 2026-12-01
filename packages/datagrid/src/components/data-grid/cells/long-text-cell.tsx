"use client";

import { Popover, PopoverContent } from "@repo/ui/components/popover";
import { Textarea } from "@repo/ui/components/textarea";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns.ts";
import { insertTextAtSelection } from "../../../lib/data-grid-dom.ts";
import { getEditEndForKey } from "../../../lib/data-grid-edit.ts";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types.ts";
import { getTextCellValue } from "../../../lib/data-grid-values.ts";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper.tsx";
import { coverAnchor } from "./editor-layout.ts";
import { getPopoverEditEnds } from "./popover-edit-ends.ts";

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

  const { onOpenChange } = getPopoverEditEnds(cell);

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
      cell.setDraft(parseText(textarea.value));
    }

    textarea.scrollTop = textarea.scrollHeight;

    return false;
  }, [cell]);

  const onTextareaKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    const end = getEditEndForKey(event.nativeEvent, "mod-commit");

    if (end) {
      event.preventDefault();
      cell.endEdit(end);
    }
  };

  const onTextareaChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    cell.setDraft(parseText(event.currentTarget.value));
  };

  return (
    <>
      <DataGridCellWrapper<TData> {...props} ref={wrapperRef}>
        <span data-slot="data-grid-cell-content">{value}</span>
      </DataGridCellWrapper>
      <Popover open={isEditing} onOpenChange={onOpenChange}>
        <PopoverContent
          aria-label={label}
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
