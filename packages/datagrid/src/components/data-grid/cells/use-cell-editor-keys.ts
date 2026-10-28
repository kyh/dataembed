import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import type { DataGridCellProps } from "../../../lib/data-grid-types";
import { getIsPrintableKey, stopEditingOnTab } from "../data-grid-cell-wrapper";

interface CellEditorKeysOptions<TData extends RowData> {
  cellProps: DataGridCellProps<TData>;
  /** Saves the edit (Enter, Tab). */
  commit: () => void;
  /** Throws the edit away (Escape). */
  revert: () => void;
}

/**
 * The cell keys of a typed editor. Typing on the focused cell starts editing with that
 * character, which the editor reads once with `takePendingChar()` as it opens. While editing,
 * Enter commits and moves down, Tab / Shift+Tab commit and move sideways, and Escape reverts.
 */
export const useCellEditorKeys = <TData extends RowData>({
  cellProps: { cell, isEditing, isFocused, readOnly },
  commit,
  revert,
}: CellEditorKeysOptions<TData>) => {
  const pendingCharRef = React.useRef<string | null>(null);

  const onWrapperKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!isEditing) {
        if (isFocused && !readOnly && getIsPrintableKey(event)) {
          pendingCharRef.current = event.key;
        }
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        commit();
        cell.table.stopEditing({ moveToNextRow: true });
      } else if (event.key === "Tab") {
        commit();
        stopEditingOnTab(cell, event);
      } else if (event.key === "Escape") {
        event.preventDefault();
        revert();
        cell.table.stopEditing();
      }
    },
    [cell, commit, isEditing, isFocused, readOnly, revert],
  );

  const takePendingChar = React.useCallback(() => {
    const pendingChar = pendingCharRef.current;
    pendingCharRef.current = null;
    return pendingChar;
  }, []);

  return { onWrapperKeyDown, takePendingChar };
};
