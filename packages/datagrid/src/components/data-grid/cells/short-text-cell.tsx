"use client";

import type { RowData } from "@tanstack/react-table";

import type { CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import { getTextCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";
import { TextCellEditor } from "./text-cell-editor";

const parseText = (text: string) => (text === "" ? null : text);

export const ShortTextCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const value = getTextCellValue(cell.getValue<CellValue>());

  return (
    <DataGridCellWrapper<TData> {...props}>
      {focus.kind === "editing" ? (
        <TextCellEditor cell={cell} initialValue={value} parse={parseText} seed={focus.seed} />
      ) : (
        <div data-slot="data-grid-cell-content" className="size-full overflow-hidden outline-none">
          {value}
        </div>
      )}
    </DataGridCellWrapper>
  );
};
