import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { moveCaretToEnd, replaceEditableText } from "../../../lib/data-grid-dom";
import type { DataGridCellProps } from "../../../lib/data-grid-types";
import { useCellEditorKeys } from "./use-cell-editor-keys";
import { useEditSessionCommit } from "./use-edit-session-commit";

interface EditableTextCellOptions<TData extends RowData> {
  cellProps: DataGridCellProps<TData>;
  /** The cell's current value as text. */
  initialValue: string;
  /** Turns the edited text into the value to write. */
  parse: (text: string) => JsonValue;
}

/**
 * In-place text editing on a `contentEditable` element, with the keys of `useCellEditorKeys`;
 * blur commits too. Each edit session commits once, so Enter's commit isn't repeated by the
 * blur that follows it.
 */
export const useEditableTextCell = <TData extends RowData>({
  cellProps,
  initialValue,
  parse,
}: EditableTextCellOptions<TData>) => {
  const { cell, isEditing, readOnly } = cellProps;
  const contentRef = React.useRef<HTMLDivElement>(null);
  const wasEditingRef = React.useRef(false);

  const commit = useEditSessionCommit(
    isEditing,
    React.useCallback(() => {
      const text = contentRef.current?.textContent ?? "";
      if (!readOnly && text !== initialValue) {
        cell.setValue(parse(text));
      }
    }, [cell, initialValue, parse, readOnly]),
  );

  const revert = React.useCallback(() => {
    if (contentRef.current) {
      contentRef.current.textContent = initialValue;
    }
  }, [initialValue]);

  const { onWrapperKeyDown, takePendingChar } = useCellEditorKeys({ cellProps, commit, revert });

  const onBlur = React.useCallback(() => {
    commit();
    cell.table.stopEditing();
  }, [cell, commit]);

  React.useEffect(() => {
    const element = contentRef.current;
    const wasEditing = wasEditingRef.current;
    wasEditingRef.current = isEditing;
    if (!element || !isEditing || wasEditing) {
      return;
    }
    element.textContent = initialValue;
    element.focus();
    const pendingChar = takePendingChar();
    if (pendingChar) {
      replaceEditableText(element, pendingChar);
    } else {
      moveCaretToEnd(element);
    }
  }, [initialValue, isEditing, takePendingChar]);

  return { contentRef, onBlur, onWrapperKeyDown };
};
