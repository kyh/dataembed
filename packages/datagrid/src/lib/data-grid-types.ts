import type { SelectOptionColor } from "@repo/contract/crm/attribute-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { RowHeight } from "@repo/contract/crm/view-schema";
import type { Cell, RowData } from "@tanstack/react-table";
import type * as React from "react";

import type { CellFocus } from "./data-grid-edit";
import type { DataGridFeatures } from "./data-grid-features";

export type NavigationDirection =
  | "up"
  | "down"
  | "left"
  | "right"
  | "home"
  | "end"
  | "ctrl+up"
  | "ctrl+down"
  | "ctrl+home"
  | "ctrl+end"
  | "pageup"
  | "pagedown"
  | "pageleft"
  | "pageright"
  | "tab"
  | "shift+tab";

/** A cell addressed by stable ids — never by index, so server-side sorting can't misplace it. */
export interface CellPosition {
  columnId: string;
  rowId: string;
}

/**
 * A value as the grid reads it off a row. Data columns' accessors must return JSON values
 * (`RecordRow.values[attributeId]`); `undefined` means the row has no value for the column.
 */
export type CellValue = JsonValue | undefined;

/** One cell write, as handed to `onCellsUpdate`. */
export interface CellUpdate extends CellPosition {
  value: JsonValue;
}

/** One cell write with the value it replaced, kept for undo/redo. */
export interface CellChange extends CellPosition {
  next: JsonValue;
  previous: JsonValue;
}

export interface CellHistoryState {
  redo: CellChange[][];
  undo: CellChange[][];
}

export type SvgIcon = React.ComponentType<React.SVGProps<SVGSVGElement>>;

export interface CellSelectOption {
  color?: SelectOptionColor;
  label: string;
  value: string;
}

/** Core editable cell variants. Anything else renders through `columnDef.cell` (a custom cell). */
export type CellOpts =
  | { variant: "short-text" }
  | { variant: "long-text" }
  | {
      variant: "number";
      /** Display formatting, e.g. `{ style: "currency", currency: "USD" }`. Editing stays raw. */
      formatOptions?: Intl.NumberFormatOptions;
      /**
       * The numbers the cell takes: from `min` to `max`, in multiples of `step` counted from
       * `min`. A number typed or pasted outside them is refused like text that isn't a number.
       */
      max?: number;
      min?: number;
      step?: number;
    }
  | { variant: "select"; options: CellSelectOption[] }
  | { variant: "multi-select"; options: CellSelectOption[] }
  | { variant: "checkbox" }
  | {
      variant: "date";
      /**
       * A timestamp rather than a calendar date: shows the local date and time, edits with a
       * time input next to the calendar and writes a full ISO instant (`toISOString()`).
       */
      withTime?: boolean;
    }
  | { variant: "url" };

export type CellVariant = CellOpts["variant"];

export interface DataGridColumnMeta {
  /** Core cell variant. Omit it and set `columnDef.cell` to render a custom cell instead. */
  cell?: CellOpts;
  /** Header icon; defaults to the variant's icon. */
  icon?: SvgIcon;
  /** Header label; defaults to a string `header`, then the column id. */
  label?: string;
}

interface ColumnWindowItem {
  end: number;
  index: number;
  start: number;
}

export interface ColumnWindow {
  centerCount: number;
  centerEnd: number;
  centerStart: number;
  items: ColumnWindowItem[];
  startCount: number;
}

export interface DataGridCellProps<TData extends RowData> {
  cell: Cell<DataGridFeatures, TData>;
  columnIndex: number;
  focus: CellFocus;
  isSelected: boolean;
  readOnly: boolean;
  rowHeight: RowHeight;
  width: number;
}

/** A short status message from a grid action (copy, paste, undo, …), shown as a toast by default. */
export interface DataGridNotice {
  message: string;
  variant: "error" | "success";
}

/** How `onRowsDelete` answered. `kept`: nothing was deleted (declined, or a failure it reported). */
export type RowsDeleteOutcome = "deleted" | "kept";

export interface ContextMenuState {
  open: boolean;
  x: number;
  y: number;
}

export interface PasteDialogState {
  clipboardText: string;
  open: boolean;
  rowsNeeded: number;
}
