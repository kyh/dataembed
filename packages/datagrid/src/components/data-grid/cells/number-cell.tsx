"use client";

import type { RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { formatNumberCellValue, getNumberCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { useEditSessionCommit } from "./use-edit-session-commit";

const parseNumber = (text: string): number | null => {
  if (text.trim() === "") {
    return null;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

export const NumberCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing, isFocused, readOnly } = props;
  const value = getNumberCellValue(cell.getValue<CellValue>());
  const cellOpts = cell.column.columnDef.meta?.cell;
  const numberOpts = cellOpts?.variant === "number" ? cellOpts : undefined;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const pendingCharRef = React.useRef<string | null>(null);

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
        cell.table.stopEditing(
          event.key === "Enter"
            ? { moveToNextRow: true }
            : { direction: event.shiftKey ? "shift+tab" : "tab" },
        );
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (inputRef.current) {
          inputRef.current.value = value === null ? "" : String(value);
        }
        cell.table.stopEditing();
      }
    },
    [cell, commit, isEditing, isFocused, readOnly, value],
  );

  React.useEffect(() => {
    const input = inputRef.current;
    if (!isEditing || !input) {
      return;
    }
    input.focus();
    const pendingChar = pendingCharRef.current;
    pendingCharRef.current = null;
    if (pendingChar) {
      input.value = pendingChar;
    } else {
      input.select();
    }
  }, [isEditing]);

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
