"use client";

import type { Cell, RowData } from "@tanstack/react-table";
import * as React from "react";

import { getColumnLabel } from "../../../lib/data-grid-columns";
import { insertTextAtSelection } from "../../../lib/data-grid-dom";
import { COMMIT, getEditEndForKey } from "../../../lib/data-grid-edit";
import type { EditSeed } from "../../../lib/data-grid-edit";
import type { DataGridFeatures } from "../../../lib/data-grid-features";
import type { CellOpts, CellValue, DataGridCellProps } from "../../../lib/data-grid-types";
import {
  formatNumberCellValue,
  getNumberCellValue,
  parseNumberCellText,
} from "../../../lib/data-grid-values";
import type { NumberCellValue } from "../../../lib/data-grid-values";
import { DataGridCellWrapper } from "../data-grid-cell-wrapper";

type NumberOpts = Extract<CellOpts, { variant: "number" }>;

interface NumberEditorProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  numberOpts: NumberOpts | undefined;
  seed: EditSeed;
  value: NumberCellValue | null;
}

/**
 * The input of an editing number cell. A text input, not type="number": browsers sanitize an
 * invalid number input to "", which would read as "cleared". Text that isn't a number the cell
 * takes shows as invalid: Enter or Tab keeps the editor open to fix it, and any other close keeps
 * the stored value, each saying what the cell takes.
 */
const NumberEditor = <TData extends RowData>({
  cell,
  numberOpts,
  seed,
  value,
}: NumberEditorProps<TData>) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  // The session's draft changes don't render the cell, so the input keeps its own flag.
  const [unreadable, setUnreadable] = React.useState(false);
  const draft = cell.getEditSession()?.draft;
  const shown = draft?.kind === "value" ? getNumberCellValue(draft.value) : value;
  const label = getColumnLabel(cell.column);
  const problem = `${label}: ${numberOpts?.expected ?? "enter a number"}`;

  const reportDraft = (text: string) => {
    const next = parseNumberCellText(text, numberOpts);
    const isUnreadable = next === null && text.trim() !== "";
    setUnreadable(isUnreadable);
    if (isUnreadable) {
      cell.setUnreadableDraft(problem);
    } else {
      cell.setDraft(next);
    }
  };

  const open = React.useEffectEvent((input: HTMLInputElement, openSeed: EditSeed) => {
    input.focus();
    input.select();
    if (openSeed.kind === "typed" && cell.getEditSession()?.draft.kind !== "value") {
      insertTextAtSelection(input, openSeed.char);
      // The insert may not reach onChange, and the typed character is the edit.
      reportDraft(input.value);
    }
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the input's DOM focus, selection and typed character as the editor opens
  React.useEffect(() => {
    if (inputRef.current) {
      open(inputRef.current, seed);
    }
  }, [seed]);

  const onChange = (event: React.ChangeEvent<HTMLInputElement>) =>
    reportDraft(event.currentTarget.value);

  const onBlur = () => {
    cell.endEdit(COMMIT);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const end = getEditEndForKey(event.nativeEvent, "commit-down");
    if (!end) {
      return;
    }
    event.preventDefault();
    if (unreadable && end.kind === "commit") {
      cell.table.notify({ message: problem, variant: "error" });
    } else {
      cell.endEdit(end);
    }
  };

  return (
    <input
      aria-label={label}
      aria-invalid={unreadable || undefined}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      ref={inputRef}
      defaultValue={shown ?? ""}
      className="w-full border-none bg-transparent p-0 tabular-nums outline-none aria-invalid:text-destructive"
      onBlur={onBlur}
      onChange={onChange}
      onKeyDown={onKeyDown}
    />
  );
};

export const NumberCell = <TData extends RowData>(props: DataGridCellProps<TData>) => {
  const { cell, focus } = props;
  const value = getNumberCellValue(cell.getValue<CellValue>());
  const cellOpts = cell.column.columnDef.meta?.cell;
  const numberOpts = cellOpts?.variant === "number" ? cellOpts : undefined;

  return (
    <DataGridCellWrapper<TData> {...props}>
      {focus.kind === "editing" ? (
        <NumberEditor cell={cell} numberOpts={numberOpts} seed={focus.seed} value={value} />
      ) : (
        <span data-slot="data-grid-cell-content" className="tabular-nums">
          {formatNumberCellValue(value, numberOpts?.formatOptions)}
        </span>
      )}
    </DataGridCellWrapper>
  );
};
