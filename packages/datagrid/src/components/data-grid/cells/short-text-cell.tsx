"use client";

import type { RowData } from "@tanstack/react-table";

import { cn } from "cn";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getTextCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { useEditableTextCell } from "./use-editable-text-cell";

const parseText = (text: string) => (text === "" ? null : text);

export const ShortTextCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, isEditing } = props;
  const initialValue = getTextCellValue(cell.getValue<CellValue>());
  const { contentRef, onBlur, onWrapperKeyDown } = useEditableTextCell({
    cellProps: props,
    initialValue,
    parse: parseText,
  });

  return (
    <DataGridCellWrapper<TData> {...props} onKeyDown={onWrapperKeyDown}>
      <div
        key={isEditing ? "editing" : "display"}
        role={isEditing ? "textbox" : undefined}
        aria-label={isEditing ? getColumnLabel(cell.column) : undefined}
        data-slot="data-grid-cell-content"
        contentEditable={isEditing}
        suppressContentEditableWarning
        tabIndex={-1}
        ref={contentRef}
        onBlur={isEditing ? onBlur : undefined}
        className={cn("size-full overflow-hidden outline-none", {
          "whitespace-nowrap **:inline **:whitespace-nowrap [&_br]:hidden": isEditing,
        })}
      >
        {isEditing ? null : initialValue}
      </div>
    </DataGridCellWrapper>
  );
};
