import type { JsonValue } from "@repo/contract/value/value-schema";
import {
  assignPrototypeAPIs,
  assignTableAPIs,
  makeStateUpdater,
  setStateSlice,
} from "@tanstack/react-table";
import type { OnChangeFn, TableFeature } from "@tanstack/react-table";

import { COMMIT, NO_DRAFT, transitionEdit, VALUE_SEED } from "../data-grid-edit.ts";
import type {
  EditAccess,
  EditEnd,
  EditEvent,
  EditOutcome,
  EditSeed,
  EditSession,
  EditStep,
} from "../data-grid-edit.ts";
import { getIsSameCell } from "../data-grid-layout.ts";
import { asDataGrid, getCanEditColumn } from "./data-grid-table.ts";
import type { DataGridCell, DataGridColumn, DataGridTable } from "./data-grid-table.ts";

export interface TableState_DataGridCellEditing {
  editSession: EditSession | null;
}

export interface TableOptions_DataGridCellEditing {
  onEditSessionChange?: OnChangeFn<EditSession | null>;
}

export interface ColumnDef_DataGridCellEditing {
  /**
   * Core cells are editable unless this is `false`. Custom cells (`columnDef.cell`) are
   * read-only unless this is `true`; an editable custom cell renders its own editor while
   * `cell.getEditSession()` is set and ends it with `cell.endEdit({ kind: "pick", value })` or
   * `cell.endEdit(CANCEL)`.
   */
  enableCellEditing?: boolean;
}

export interface Table_DataGridCellEditing {
  /** Ends the open session, whichever cell it is on. */
  endEdit: (end: EditEnd) => EditOutcome;
  getEditSession: () => EditSession | null;
}

export interface Column_DataGridCellEditing {
  getCanEdit: () => boolean;
}

export interface Cell_DataGridCellEditing {
  /** Ends this cell's session; another cell's, or none, is refused. */
  endEdit: (end: EditEnd) => EditOutcome;
  getCanEdit: () => boolean;
  /** The open session when it is this cell's. */
  getEditSession: () => EditSession | null;
  /** The editor's text no longer reads as a value: closing it keeps the stored one. */
  resetDraft: () => EditOutcome;
  /** The value the editor would write; only a draft is ever written by a commit. */
  setDraft: (value: JsonValue) => EditOutcome;
  /**
   * The editor's text reads as no value the cell takes: a commit keeps the stored one and says
   * `problem` (what to type instead) as an error notice.
   */
  setUnreadableDraft: (problem: string) => EditOutcome;
  /** Focuses the cell alone (no range, no checked rows) and opens its editor. */
  startEdit: (seed?: EditSeed) => EditOutcome;
}

const getEditAccess = (column: DataGridColumn) => {
  if (!getCanEditColumn(column)) {
    return "read-only" satisfies EditAccess;
  }

  return (
    column.columnDef.meta?.cell?.variant === "checkbox" ? "no-editor" : "editable"
  ) satisfies EditAccess;
};

const getCellPosition = (cell: DataGridCell) => ({
  columnId: cell.column.id,
  rowId: cell.row.id,
});

const STARTED: EditOutcome = { kind: "started" };

const DRAFTED: EditOutcome = { kind: "drafted" };

const CANCELLED: EditOutcome = { kind: "cancelled" };

const applyEditStep = (table: DataGridTable, step: EditStep) => {
  switch (step.kind) {
    case "refuse": {
      return { kind: "refused", reason: step.reason } satisfies EditOutcome;
    }

    case "open": {
      table.select({ anchor: step.session.cell, type: "range" });
      setStateSlice(table, "editSession", step.session);

      return STARTED;
    }

    case "draft": {
      setStateSlice(table, "editSession", step.session);

      return DRAFTED;
    }

    case "cancel": {
      setStateSlice(table, "editSession", null);

      return CANCELLED;
    }

    case "commit": {
      setStateSlice(table, "editSession", null);
      const [written = null] = step.write ? table.updateCells(step.write) : [];

      if (step.move) {
        table.navigate(step.move);
      }

      return { kind: "committed", written } satisfies EditOutcome;
    }

    case "drop": {
      setStateSlice(table, "editSession", null);
      table.notify({ message: step.problem, variant: "error" });

      if (step.move) {
        table.navigate(step.move);
      }

      return { kind: "committed", written: null } satisfies EditOutcome;
    }

    default: {
      return step satisfies never;
    }
  }
};

const runEdit = (table: DataGridTable, event: EditEvent) =>
  applyEditStep(table, transitionEdit(table.atoms.editSession.get(), event));

export const dataGridCellEditingFeature: TableFeature = {
  assignCellPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridCellEditingFeature", prototype, table, {
      cell_endEdit: {
        fn: (cell: DataGridCell, end: EditEnd) =>
          runEdit(cell.table, { cell: getCellPosition(cell), end, kind: "end" }),
      },
      cell_getCanEdit: { fn: (cell: DataGridCell) => getCanEditColumn(cell.column) },
      cell_getEditSession: {
        fn: (cell: DataGridCell) => {
          const session = cell.table.atoms.editSession.get();

          return getIsSameCell(session?.cell, getCellPosition(cell)) ? session : null;
        },
      },
      cell_resetDraft: {
        fn: (cell: DataGridCell) =>
          runEdit(cell.table, { cell: getCellPosition(cell), draft: NO_DRAFT, kind: "draft" }),
      },
      cell_setDraft: {
        fn: (cell: DataGridCell, value: JsonValue) =>
          runEdit(cell.table, {
            cell: getCellPosition(cell),
            draft: { kind: "value", value },
            kind: "draft",
          }),
      },
      cell_setUnreadableDraft: {
        fn: (cell: DataGridCell, problem: string) =>
          runEdit(cell.table, {
            cell: getCellPosition(cell),
            draft: { kind: "unreadable", problem },
            kind: "draft",
          }),
      },
      cell_startEdit: {
        fn: (cell: DataGridCell, seed: EditSeed = VALUE_SEED) =>
          runEdit(cell.table, {
            access: getEditAccess(cell.column),
            cell: getCellPosition(cell),
            kind: "start",
            seed,
          }),
      },
    });
  },
  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridCellEditingFeature", prototype, table, {
      column_getCanEdit: { fn: getCanEditColumn },
    });
  },
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridCellEditingFeature", table, {
      table_endEdit: {
        fn: (end: EditEnd) => runEdit(instance, { cell: null, end, kind: "end" }),
      },
      table_getEditSession: { fn: () => instance.atoms.editSession.get() },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridCellEditing = {
      onEditSessionChange: makeStateUpdater("editSession", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({ editSession: null, ...initialState }),
  initTableInstanceData: (table) => {
    const instance = asDataGrid(table);

    const endOffSelection = () => {
      const session = instance.atoms.editSession.get();

      if (!session) {
        return;
      }

      const selection = instance.getSelection();

      if (selection.kind !== "none" || !getIsSameCell(selection.focus, session.cell)) {
        runEdit(instance, { cell: null, end: COMMIT, kind: "end" });
      }
    };

    instance.atoms.cellSelection.subscribe(endOffSelection);
    instance.atoms.rowSelection.subscribe(endOffSelection);
  },
};
