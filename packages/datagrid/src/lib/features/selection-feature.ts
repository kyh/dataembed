import { assignTableAPIs, makeStateUpdater, setStateSlice } from "@tanstack/react-table";
import type { OnChangeFn, TableFeature } from "@tanstack/react-table";

import { getIsDataColumn } from "../data-grid-columns.ts";
import {
  getSelectionContext,
  parseSelection,
  serializeSelection,
  transitionSelection,
} from "../data-grid-selection.ts";
import type { GridSelection, SelectionEvent } from "../data-grid-selection.ts";
import type { CellPosition, ContextMenuState } from "../data-grid-types.ts";
import { asDataGrid } from "./data-grid-table.ts";
import type { DataGridTable } from "./data-grid-table.ts";

export interface TableState_DataGridSelection {
  /** Where a Shift-click run of checked rows starts. */
  anchorRowId: string | null;
  cellDragAnchor: CellPosition | null;
  contextMenu: ContextMenuState;
}

export interface TableOptions_DataGridSelection {
  onAnchorRowIdChange?: OnChangeFn<string | null>;
  onCellDragAnchorChange?: OnChangeFn<CellPosition | null>;
  onContextMenuChange?: OnChangeFn<ContextMenuState>;
}

export interface Table_DataGridSelection {
  closeContextMenu: () => void;
  endCellDrag: () => void;
  getCellDragAnchor: () => CellPosition | null;
  /** Whether the selection highlights the row (checked), or the cell: what commands act on. */
  getIsSelected: (rowId: string, columnId?: string) => boolean;
  /** What is selected; the same object until that changes. */
  getSelection: () => GridSelection;
  openContextMenu: (position: NonNullable<ContextMenuState>) => void;
  /** The one way to change the selection (`lib/data-grid-selection.ts` names the gestures). */
  select: (event: SelectionEvent) => GridSelection;
  startCellDrag: (cell: CellPosition) => void;
}

const select = (table: DataGridTable, event: SelectionEvent) => {
  const before = table.getSelection();
  const state = { anchorRowId: table.atoms.anchorRowId.get(), selection: before };
  const next = transitionSelection(state, event, getSelectionContext(table));

  if (next === state) {
    return before;
  }

  const { cellSelection, rowSelection } = serializeSelection(next.selection);
  table._reactivity.batch(() => {
    setStateSlice(table, "anchorRowId", next.anchorRowId);
    setStateSlice(table, "cellSelection", cellSelection);
    setStateSlice(table, "rowSelection", rowSelection);
  });

  return table.getSelection();
};

const getIsSelected = (table: DataGridTable, rowId: string, columnId?: string) => {
  const selection = table.getSelection();

  switch (selection.kind) {
    case "none": {
      return false;
    }

    case "rows": {
      const isChecked = table.getRowModel().rowsById[rowId]?.getIsSelected() ?? false;

      return columnId === undefined
        ? isChecked
        : isChecked && getIsDataColumn(table.getAllFlatColumnsById()[columnId]);
    }

    case "cells": {
      const cell =
        columnId === undefined
          ? undefined
          : table.getRowModel().rowsById[rowId]?.getAllCellsByColumnId()[columnId];

      return cell?.getIsSelected() ?? false;
    }

    default: {
      return selection satisfies never;
    }
  }
};

export const dataGridSelectionFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridSelectionFeature", table, {
      table_closeContextMenu: {
        fn: () => {
          if (instance.atoms.contextMenu.get()) {
            setStateSlice(instance, "contextMenu", null);
          }
        },
      },
      table_endCellDrag: {
        fn: () => {
          if (instance.atoms.cellDragAnchor.get()) {
            setStateSlice(instance, "cellDragAnchor", null);
          }
        },
      },
      table_getCellDragAnchor: { fn: () => instance.atoms.cellDragAnchor.get() },
      table_getIsSelected: {
        fn: (rowId: string, columnId?: string) => getIsSelected(instance, rowId, columnId),
      },
      table_getSelection: {
        fn: () =>
          parseSelection(
            instance.atoms.cellSelection.get(),
            instance.atoms.rowSelection.get(),
            instance.getRowModel().rows.map((row) => row.id),
          ),
        memoDeps: () => [
          instance.atoms.cellSelection.get(),
          instance.atoms.rowSelection.get(),
          instance.getRowModel().rows,
        ],
      },
      table_openContextMenu: {
        fn: (menu: NonNullable<ContextMenuState>) => {
          setStateSlice(instance, "contextMenu", menu);
        },
      },
      table_select: { fn: (event: SelectionEvent) => select(instance, event) },
      table_startCellDrag: {
        fn: (cell: CellPosition) => {
          setStateSlice(instance, "cellDragAnchor", cell);
        },
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridSelection = {
      onAnchorRowIdChange: makeStateUpdater("anchorRowId", table),
      onCellDragAnchorChange: makeStateUpdater("cellDragAnchor", table),
      onContextMenuChange: makeStateUpdater("contextMenu", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({
    anchorRowId: null,
    cellDragAnchor: null,
    contextMenu: null,
    ...initialState,
  }),
};
