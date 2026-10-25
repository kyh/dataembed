import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { moveCaretToEnd, replaceEditableText } from "../../../lib/data-grid-dom";
import type { DataGridCellProps } from "../../../lib/data-grid-types";
import { useEditSessionCommit } from "./use-edit-session-commit";

interface EditableTextCellOptions<TData extends RowData> {
  cellProps: DataGridCellProps<TData>;
  /** The cell's current value as text. */
  initialValue: string;
  /** Turns the edited text into the value to write. */
  parse: (text: string) => JsonValue;
}

/**
 * In-place text editing on a `contentEditable` element: typing on a focused cell starts
 * editing with that character, Enter/Tab commit and move, Escape reverts, blur commits. Each
 * edit session commits once, so Enter's commit isn't repeated by the blur that follows it.
 */
export const useEditableTextCell = <TData extends RowData>({
  cellProps: { cell, isEditing, isFocused, readOnly },
  initialValue,
  parse,
}: EditableTextCellOptions<TData>) => {
  const contentRef = React.useRef<HTMLDivElement>(null);
  const pendingCharRef = React.useRef<string | null>(null);
  const wasEditingRef = React.useRef(false);

  const getText = React.useCallback(() => contentRef.current?.textContent ?? "", []);

  const commit = useEditSessionCommit(
    isEditing,
    React.useCallback(() => {
      const text = getText();
      if (!readOnly && text !== initialValue) {
        cell.setValue(parse(text));
      }
    }, [cell, getText, initialValue, parse, readOnly]),
  );

  const onBlur = React.useCallback(() => {
    commit();
    cell.table.stopEditing();
  }, [cell, commit]);

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!isEditing) {
        const isPrintable = event.key.length === 1 && !event.ctrlKey && !event.metaKey;
        if (isFocused && !readOnly && isPrintable) {
          pendingCharRef.current = event.key;
        }
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        commit();
        if (event.key === "Enter") {
          cell.table.stopEditing({ moveToNextRow: true });
        } else {
          cell.table.stopEditing({ direction: event.shiftKey ? "shift+tab" : "tab" });
        }
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (contentRef.current) {
          contentRef.current.textContent = initialValue;
        }
        cell.table.stopEditing();
      }
    },
    [cell, commit, initialValue, isEditing, isFocused, readOnly],
  );

  React.useEffect(() => {
    const element = contentRef.current;
    const wasEditing = wasEditingRef.current;
    wasEditingRef.current = isEditing;
    if (!element || !isEditing || wasEditing) {
      return;
    }
    element.textContent = initialValue;
    element.focus();
    const pendingChar = pendingCharRef.current;
    pendingCharRef.current = null;
    if (pendingChar) {
      replaceEditableText(element, pendingChar);
    } else {
      moveCaretToEnd(element);
    }
  }, [initialValue, isEditing]);

  return { contentRef, onBlur, onWrapperKeyDown };
};
