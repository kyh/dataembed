"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { formatNumberCellValue, getNumberCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { useCellEditorKeys } from "./use-cell-editor-keys";
import { useEditSessionCommit } from "./use-edit-session-commit";

const parseNumber = (text: string): number | null => {
  if (text.trim() === "") {
    return null;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

export const NumberCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, readOnly } = props;
  const value = getNumberCellValue(cell.getValue<CellValue>());
  const cellOpts = cell.column.columnDef.meta?.cell;
  const numberOpts = cellOpts?.variant === "number" ? cellOpts : undefined;
  const inputRef = React.useRef<HTMLInputElement>(null);

  const commit = useEditSessionCommit(
    isEditing,
    React.useCallback(() => {
      const text = inputRef.current?.value ?? "";
      const next = parseNumber(text);
      // An unparseable entry keeps the old value rather than clearing it.
      if (!readOnly && next !== value && (next !== null || text.trim() === "")) {
        cell.setValue(next);
      }
    }, [cell, readOnly, value]),
  );

  const revert = React.useCallback(() => {
    if (inputRef.current) {
      inputRef.current.value = value === null ? "" : String(value);
    }
  }, [value]);

  const { onWrapperKeyDown, takePendingChar } = useCellEditorKeys({
    cellProps: props,
    commit,
    revert,
  });

  const onBlur = React.useCallback(() => {
    commit();
    cell.table.stopEditing();
  }, [cell, commit]);

  React.useEffect(() => {
    const input = inputRef.current;
    if (!isEditing || !input) {
      return;
    }
    input.focus();
    const pendingChar = takePendingChar();
    if (pendingChar) {
      input.value = pendingChar;
    } else {
      input.select();
    }
  }, [isEditing, takePendingChar]);

  return (
    <DataGridCellWrapper<TData> {...props} onKeyDown={onWrapperKeyDown}>
      {isEditing ? (
        // A text input, not type="number": browsers sanitize an invalid number input to "", which
        // would read as "cleared" on commit. parseNumber rejects junk and keeps the old value.
        <input
          aria-label={getColumnLabel(cell.column)}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          ref={inputRef}
          defaultValue={value ?? ""}
          className="w-full border-none bg-transparent p-0 tabular-nums outline-none"
          onBlur={onBlur}
        />
      ) : (
        <span data-slot="data-grid-cell-content" className="tabular-nums">
          {formatNumberCellValue(value, numberOpts?.formatOptions)}
        </span>
      )}
    </DataGridCellWrapper>
  );
};
