import type { SelectOptionColor } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { RowHeight } from "@repo/contract/view/view-schema";
import type { Cell, Column, RowData, Table } from "@tanstack/react-table";
import type * as React from "react";

import type { CellFocus } from "./data-grid-edit.ts";
import type { DataGridFeatures } from "./data-grid-features.ts";

export type GridTable<TData extends RowData> = Table<DataGridFeatures, TData>;

export type GridColumn<TData extends RowData> = Column<DataGridFeatures, TData>;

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
 * (`DataRecord.values[fieldId]`); `undefined` means the row has no value for the column.
 */
export type CellValue = JsonValue | undefined;

/** One cell write, as handed to `onCellsUpdate`. */
export interface CellUpdate extends CellPosition {
  value: JsonValue;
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
      /**
       * What to type instead of text the cell won't take, after its label: "enter a number like
       * 12000 or 0.5". Default: "enter a number".
       */
      expected?: string;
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

/** A short status message from a grid action (copy, paste, …), shown as a toast by default. */
export interface DataGridNotice {
  message: string;
  variant: "error" | "success";
}

/** How `onRowsDelete` answered. `kept`: nothing was deleted (declined, or a failure it reported). */
export type RowsDeleteOutcome = "deleted" | "kept";

/** Where the open context menu sits, in viewport pixels; null while it is closed. */
export type ContextMenuState = { cell: CellPosition; x: number; y: number } | null;

/** A cut cell and the value it held when cut. */
export interface CutCell extends CellPosition {
  value: JsonValue;
}

/**
 * A cut waiting for its paste. Pasting its `text` moves it; any other text pastes as a copy. Copy,
 * a new cut, clear, Escape and every applied paste end it.
 */
export interface PendingCut {
  /** Laid out like `text`; null is a gap between ranges. */
  cells: readonly (readonly (CutCell | null)[])[];
  /** Built once with `cells`, so a row's set keeps its identity for the life of the cut. */
  columnIdsByRow: ReadonlyMap<string, ReadonlySet<string>>;
  /** The TSV written to the clipboard, with "\n" line endings. */
  text: string;
}

export type PasteChoice = "add-rows" | "keep-rows";

/**
 * The grid's one paste: idle, asking whether to add the rows it needs, or adding them. A paste
 * that needs no rows applies at once and stays idle.
 */
export type PasteState =
  | { status: "idle" }
  | {
      anchor: CellPosition;
      rowsNeeded: number;
      /** `rowsNeeded`, capped by `maxRowsAdd`. */
      rowsToAdd: number;
      status: "confirming";
      text: string;
    }
  | {
      anchor: CellPosition;
      rowsNeeded: number;
      rowsToAdd: number;
      /** This run's token: a cancelled or superseded run writes nothing. */
      run: symbol;
      status: "adding-rows";
      text: string;
    };

export type PasteRefusal = "busy" | "empty-clipboard" | "no-target" | "nothing-waiting";

/** How a paste ended. Counts are cells. */
export type PasteOutcome =
  | {
      kind: "applied";
      /** The clipboard held the pending cut's text: a move, not a copy. */
      moved: boolean;
      pastedCount: number;
      skippedCount: number;
      /** Past the last row or column. */
      unplacedCount: number;
    }
  | { kind: "confirming"; rowsNeeded: number; rowsToAdd: number }
  | { addedRowCount: number; kind: "cancelled" }
  | { kind: "refused"; reason: PasteRefusal }
  | { kind: "failed"; message: string; step: "add-rows" | "find-anchor" | "read-clipboard" };

/** The row a handler added, and the column to focus in it when the handler has a preference. */
export interface RowAddResult {
  columnId?: string;
  rowId: string;
}

/**
 * The grid's one row add: "Add row", Shift+Enter or an outside button add 1; a paste that needs
 * rows adds `count`.
 */
export type RowAdd = { kind: "idle" } | { count: number; kind: "adding" };

/** What an add control shows. `unavailable`: no `onRowAdd`, or the grid is read-only. */
export type RowAddStatus = RowAdd | { kind: "unavailable" };
