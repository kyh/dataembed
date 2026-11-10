"use client";
/* oxlint-disable jsx-a11y/prefer-tag-over-role -- a contentEditable edits inside the cell's own layout, which an input or textarea would replace */

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { Cell, RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { moveCaretToEnd, replaceEditableText } from "../../../lib/data-grid-dom";
import { COMMIT, getEditEndForKey } from "../../../lib/data-grid-edit";
import type { EditSeed } from "../../../lib/data-grid-edit";
import type { DataGridFeatures } from "../../../lib/data-grid-features";
import { getTextCellValue } from "../../../lib/data-grid-values";

interface TextCellEditorProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  /** The stored value as text. */
  initialValue: string;
  /** Turns the edited text into the value to write. */
  parse: (text: string) => JsonValue;
  seed: EditSeed;
}

/**
 * The in-place editor of a text or URL cell, mounted while the cell edits. It opens on the stored
 * text (on the draft, if it remounts mid-edit) or on the typed character, and reports each input
 * as the draft. Enter commits and moves down, Tab / Shift+Tab commit and move sideways, Escape
 * cancels; blur commits too, refused once a key has ended the edit.
 */
export const TextCellEditor = <TData extends RowData>({
  cell,
  initialValue,
  parse,
  seed,
}: TextCellEditorProps<TData>) => {
  const contentRef = React.useRef<HTMLDivElement>(null);

  const reportDraft = React.useCallback(
    (element: HTMLElement) => cell.setDraft(parse(element.textContent ?? "")),
    [cell, parse],
  );

  const open = React.useEffectEvent((element: HTMLDivElement, openSeed: EditSeed) => {
    const draft = cell.getEditSession()?.draft;
    element.textContent = draft?.kind === "value" ? getTextCellValue(draft.value) : initialValue;
    element.focus();
    if (openSeed.kind === "typed" && draft?.kind !== "value") {
      replaceEditableText(element, openSeed.char);
      // The insert may not reach onInput, and the typed character is the edit.
      reportDraft(element);
    } else {
      moveCaretToEnd(element);
    }
  });

  React.useEffect(() => {
    if (contentRef.current) {
      open(contentRef.current, seed);
    }
  }, [seed]);

  const onInput = React.useCallback(
    (event: React.FormEvent<HTMLDivElement>) => {
      reportDraft(event.currentTarget);
    },
    [reportDraft],
  );

  const onBlur = React.useCallback(() => {
    cell.endEdit(COMMIT);
  }, [cell]);

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const end = getEditEndForKey(event.nativeEvent, "commit-down");
      if (end) {
        event.preventDefault();
        cell.endEdit(end);
      }
    },
    [cell],
  );

  return (
    <div
      role="textbox"
      aria-label={getColumnLabel(cell.column)}
      data-slot="data-grid-cell-content"
      contentEditable
      suppressContentEditableWarning
      tabIndex={-1}
      ref={contentRef}
      onBlur={onBlur}
      onInput={onInput}
      onKeyDown={onKeyDown}
      className="size-full overflow-hidden whitespace-nowrap outline-none **:inline **:whitespace-nowrap [&_br]:hidden"
    />
  );
};
