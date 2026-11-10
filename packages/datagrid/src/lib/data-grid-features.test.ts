import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { constructTable, tableFeatures } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";

import { getColumnMoveTarget, moveColumnBy } from "./data-grid-columns";
import { CANCEL, COMMIT, getEditEndForClose } from "./data-grid-edit";
import type { EditSeed } from "./data-grid-edit";
import { dataGridFeatures } from "./data-grid-features";
import type { DataGridFeatures } from "./data-grid-features";
import type { CellUpdate, DataGridNotice } from "./data-grid-types";

interface TestRow {
  id: string;
  values: Record<string, JsonValue>;
}

const ROWS: TestRow[] = [
  {
    id: "r1",
    values: {
      amount: 1_234_567_890_123_456,
      done: false,
      name: "Acme",
      notes: "First call",
      ratio: 123_456_789.1234567,
      stage: "lead",
      tags: ["smb"],
    },
  },
  {
    id: "r2",
    values: {
      amount: "1234567890.123456",
      done: true,
      name: "Globex",
      notes: null,
      ratio: 1.2345678901234566e-7,
      stage: "won",
      tags: [],
    },
  },
];

const COLUMNS: ColumnDef<DataGridFeatures, TestRow>[] = [
  {
    accessorFn: (row) => row.values.name,
    id: "name",
    meta: { cell: { variant: "short-text" }, label: "Name" },
  },
  {
    accessorFn: (row) => row.values.stage,
    id: "stage",
    meta: {
      cell: {
        options: [
          { label: "Lead", value: "lead" },
          { label: "Won", value: "won" },
        ],
        variant: "select",
      },
      label: "Stage",
    },
  },
  {
    accessorFn: (row) => row.values.tags,
    id: "tags",
    meta: { cell: { options: [{ label: "SMB", value: "smb" }], variant: "multi-select" } },
  },
  {
    accessorFn: (row) => row.values.name,
    cell: () => "custom",
    id: "custom",
  },
];

const NUMBER_COLUMNS: ColumnDef<DataGridFeatures, TestRow>[] = [
  {
    accessorFn: (row) => row.values.amount,
    id: "amount",
    meta: { cell: { variant: "number" }, label: "Amount" },
  },
  {
    accessorFn: (row) => row.values.ratio,
    id: "ratio",
    meta: { cell: { variant: "number" }, label: "Ratio" },
  },
];

const EDIT_COLUMNS: ColumnDef<DataGridFeatures, TestRow>[] = [
  ...COLUMNS,
  ...NUMBER_COLUMNS,
  {
    accessorFn: (row) => row.values.notes,
    id: "notes",
    meta: { cell: { variant: "long-text" }, label: "Notes" },
  },
  {
    accessorFn: (row) => row.values.done,
    id: "done",
    meta: { cell: { variant: "checkbox" }, label: "Done" },
  },
  {
    accessorFn: (row) => row.values.name,
    enableCellEditing: false,
    id: "locked",
    meta: { cell: { variant: "short-text" }, label: "Locked" },
  },
];

interface GridOptions {
  /** Where `onRowsAdd` puts new rows; omit for a grid without it. */
  addRowsAt?: "end" | "start";
  canDeleteRows?: boolean;
  canEditCells?: boolean;
  columns?: ColumnDef<DataGridFeatures, TestRow>[];
  readOnly?: boolean;
}

const createGrid = (options: GridOptions = {}) => {
  const writes: CellUpdate[][] = [];
  const deletes: string[][] = [];
  const notices: DataGridNotice[] = [];
  const table = constructTable({
    columns: options.columns ?? COLUMNS,
    data: ROWS,
    // Vanilla (non-React) reactivity, as `useTable` would install React's.
    features: tableFeatures({
      ...dataGridFeatures,
      coreReactivityFeature: storeReactivityBindings(),
    }),
    getRowId: (row) => row.id,
    onCellsUpdate:
      options.canEditCells === false
        ? undefined
        : (updates) => {
            writes.push(updates);
          },
    onNotice: (notice) => {
      notices.push(notice);
    },
    onRowsDelete:
      options.canDeleteRows === false
        ? undefined
        : (rowIds) => {
            deletes.push(rowIds);
          },
    readOnly: options.readOnly,
  });
  const { addRowsAt } = options;
  if (addRowsAt) {
    const onRowsAdd = (count: number) => {
      const added = Array.from({ length: count }, (_, index) => ({
        id: `new${index + 1}`,
        values: {},
      }));
      const { data } = table.options;
      table.setOptions((previous) => ({
        ...previous,
        data: addRowsAt === "start" ? [...added, ...data] : [...data, ...added],
      }));
    };
    table.setOptions((previous) => ({ ...previous, onRowsAdd }));
  }
  return { deletes, notices, table, writes };
};

describe("data grid writes", () => {
  it("routes edits through onCellsUpdate keyed by row id, skipping no-ops", () => {
    const { table, writes } = createGrid();
    const accepted = table.updateCells([
      { columnId: "name", rowId: "r2", value: "Initech" },
      { columnId: "stage", rowId: "r1", value: "lead" },
      { columnId: "name", rowId: "missing", value: "x" },
    ]);
    assert.deepEqual(accepted, [{ columnId: "name", rowId: "r2", value: "Initech" }]);
    assert.deepEqual(writes, [accepted]);
  });

  it("clears the selected cells to each variant's empty value, then the range and cut", () => {
    const { notices, table, writes } = createGrid();
    table.setFocusedCell("r1", "name");
    table.extendCellSelectionTo({ columnId: "tags", rowId: "r1" });
    table.setCutCellGrid([[{ columnId: "name", rowId: "r2" }]]);
    table.clearSelectedCells();
    assert.deepEqual(writes, [
      [
        { columnId: "name", rowId: "r1", value: null },
        { columnId: "stage", rowId: "r1", value: null },
        { columnId: "tags", rowId: "r1", value: [] },
      ],
    ]);
    assert.equal(table.getHasCellRangeSelection(), false);
    assert.deepEqual(table.getCutCellGrid(), []);
    assert.deepEqual(notices, [{ message: "3 cells cleared", variant: "success" }]);
  });

  it("clears nothing in a read-only grid", () => {
    const { notices, table, writes } = createGrid({ readOnly: true });
    table.setFocusedCell("r1", "name");
    table.clearSelectedCells();
    assert.deepEqual(writes, []);
    assert.deepEqual(notices, []);
  });

  it("keeps custom cells and read-only grids out of writes", () => {
    const { table, writes } = createGrid();
    table.updateCells({ columnId: "custom", rowId: "r1", value: "x" });
    assert.deepEqual(writes, []);

    const readOnly = createGrid({ readOnly: true });
    readOnly.table.updateCells({ columnId: "name", rowId: "r1", value: "x" });
    assert.deepEqual(readOnly.writes, []);
    assert.equal(readOnly.table.getIsReadOnly(), true);
  });

  it("undoes and redoes through onCellsUpdate", () => {
    const { table, writes } = createGrid();
    table.updateCells({ columnId: "name", rowId: "r1", value: "Acme Inc" });
    assert.equal(table.getCanUndo(), true);

    table.undo();
    assert.deepEqual(writes.at(-1), [{ columnId: "name", rowId: "r1", value: "Acme" }]);
    assert.equal(table.getCanUndo(), false);
    assert.equal(table.getCanRedo(), true);

    table.redo();
    assert.deepEqual(writes.at(-1), [{ columnId: "name", rowId: "r1", value: "Acme Inc" }]);
    assert.equal(table.getCanRedo(), false);
  });

  it("keeps the last 100 undo steps", () => {
    const { table, writes } = createGrid();
    for (let step = 0; step <= 100; step += 1) {
      table.updateCells({ columnId: "name", rowId: "r1", value: `step ${step}` });
    }
    let undoCount = 0;
    while (table.getCanUndo()) {
      table.undo();
      undoCount += 1;
    }
    assert.equal(undoCount, 100);
    // The oldest step (step 0) was dropped, so the first redo replays step 1.
    table.redo();
    assert.deepEqual(writes.at(-1), [{ columnId: "name", rowId: "r1", value: "step 1" }]);
  });
});

/** Pastes three lines from the last row, choosing "Create new rows" in the paste dialog. */
const pasteBelowLastRow = async (addRowsAt: "end" | "start") => {
  const { table, writes } = createGrid({ addRowsAt });
  table.setFocusedCell("r2", "name");
  table.setPasteDialog({ clipboardText: "a\nb\nc", open: true, rowsNeeded: 2 });
  await table.pasteCells({ expandRows: true });
  assert.equal(table.atoms.pasteDialog.get().open, false);
  return writes;
};

describe("paste overflow", () => {
  it("adds the missing rows and pastes into them", async () => {
    assert.deepEqual(await pasteBelowLastRow("end"), [
      [
        { columnId: "name", rowId: "r2", value: "a" },
        { columnId: "name", rowId: "new1", value: "b" },
        { columnId: "name", rowId: "new2", value: "c" },
      ],
    ]);
  });

  it("still starts at the focused row when new rows land above it", async () => {
    assert.deepEqual(await pasteBelowLastRow("start"), [
      [{ columnId: "name", rowId: "r2", value: "a" }],
    ]);
  });
});

/** Pastes `clipboardText` into a number cell. */
const pasteInto = async (rowId: string, columnId: string, clipboardText: string) => {
  const { table, writes } = createGrid({ columns: NUMBER_COLUMNS });
  table.setFocusedCell(rowId, columnId);
  table.setPasteDialog({ clipboardText, open: false, rowsNeeded: 0 });
  await table.pasteCells();
  return { table, writes };
};

describe("paste over a number", () => {
  it("writes nothing for the number the cell holds, as a double or as text", async () => {
    for (const row of ROWS) {
      for (const columnId of ["amount", "ratio"]) {
        const { table, writes } = await pasteInto(row.id, columnId, String(row.values[columnId]));
        assert.deepEqual(writes, [], `${row.id} ${columnId}`);
        assert.equal(table.getCanUndo(), false, "nothing to undo");
      }
    }
  });

  it("writes nothing for that number written another way", async () => {
    const { writes } = await pasteInto("r2", "amount", "1234567890.1234560");
    assert.deepEqual(writes, []);
  });

  it("writes a number one digit away, past what a double holds", async () => {
    const { writes } = await pasteInto("r2", "amount", "1234567890.12345600000000000001");
    assert.deepEqual(writes, [
      [{ columnId: "amount", rowId: "r2", value: "1234567890.12345600000000000001" }],
    ]);
  });
});

describe("row deletion", () => {
  it("deletes loaded rows in display order through onRowsDelete", async () => {
    const { deletes, table } = createGrid();
    assert.equal(table.getCanDeleteRows(), true);
    await table.deleteRows(["r2", "missing", "r1"]);
    assert.deepEqual(deletes, [["r1", "r2"]]);
  });

  it("is on wherever onRowsDelete is given, even where cells can't be edited", async () => {
    for (const options of [{ readOnly: true }, { canEditCells: false }]) {
      const { deletes, table } = createGrid(options);
      assert.equal(table.getCanDeleteRows(), true);
      await table.deleteRows(["r1"]);
      assert.deepEqual(deletes, [["r1"]]);
    }
  });

  it("is off without onRowsDelete", async () => {
    const { deletes, table } = createGrid({ canDeleteRows: false });
    assert.equal(table.getCanDeleteRows(), false);
    await table.deleteRows(["r1"]);
    assert.deepEqual(deletes, []);
  });
});

describe("data grid selection", () => {
  it("marks cells selected only within a range, not the lone focused cell", () => {
    const { table } = createGrid();
    table.setFocusedCell("r1", "name");
    assert.equal(table.getIsCellSelected("r1", "name"), false);
    table.extendCellSelectionTo({ columnId: "stage", rowId: "r2" });
    assert.equal(table.getIsCellSelected("r1", "name"), true);
    assert.equal(table.getIsCellSelected("r2", "stage"), true);
    assert.equal(table.getIsCellSelected("r2", "tags"), false);
  });

  it("clears ranges and row selection but keeps the focused cell", () => {
    const { table } = createGrid();
    table.setFocusedCell("r1", "name");
    table.extendCellSelectionTo({ columnId: "stage", rowId: "r2" });
    table.setRowSelection({ r2: true });
    table.clearSelection();
    assert.equal(table.getHasCellRangeSelection(), false);
    assert.equal(table.getIsSomeRowsSelected(), false);
    assert.equal(table.getFocusedCell()?.row.id, "r1");
    assert.equal(table.getFocusedCell()?.column.id, "name");
  });
});

describe("data grid state", () => {
  it("keeps state per table instance", () => {
    const first = createGrid().table;
    const second = createGrid().table;
    first.setRowHeight("tall");
    assert.equal(first.getRowHeight(), "tall");
    assert.equal(second.getRowHeight(), "short");
  });
});

const getCenterIds = (table: ReturnType<typeof createGrid>["table"]) =>
  table.getCenterVisibleLeafColumns().map((column) => column.id);

describe("column moves", () => {
  it("swaps a column with its neighbor through the column order", () => {
    const { table } = createGrid();
    moveColumnBy(table, "name", 1);
    assert.deepEqual(getCenterIds(table), ["stage", "name", "tags", "custom"]);
    moveColumnBy(table, "name", -1);
    assert.deepEqual(getCenterIds(table), ["name", "stage", "tags", "custom"]);
  });

  it("stops at the region's edges", () => {
    const { table } = createGrid();
    assert.equal(getColumnMoveTarget(table, "name", -1), null);
    assert.equal(getColumnMoveTarget(table, "custom", 1), null);
    assert.equal(getColumnMoveTarget(table, "stage", 1)?.id, "tags");
    moveColumnBy(table, "custom", 1);
    assert.deepEqual(getCenterIds(table), ["name", "stage", "tags", "custom"]);
  });

  it("keeps pinned columns within their own region", () => {
    const { table } = createGrid();
    table.getColumn("tags")?.pin("start");
    assert.equal(getColumnMoveTarget(table, "tags", 1), null);
    assert.equal(getColumnMoveTarget(table, "stage", 1)?.id, "custom");
  });
});

type TestTable = ReturnType<typeof createGrid>["table"];

const cellAt = (table: TestTable, rowId: string, columnId: string) => {
  const cell = table.getCoreRowModel().rowsById[rowId]?.getAllCellsByColumnId()[columnId];
  assert.ok(cell, `no cell ${rowId} ${columnId}`);
  return cell;
};

const getFocus = (table: TestTable) => {
  const focused = table.getFocusedCell();
  return focused ? { columnId: focused.column.id, rowId: focused.row.id } : null;
};

const createEditGrid = (options: Omit<GridOptions, "columns"> = {}) =>
  createGrid({ ...options, columns: EDIT_COLUMNS });

describe("edit sessions", () => {
  it("commits once on Enter, writes the draft and moves down; a trailing end is refused", () => {
    const { table, writes } = createEditGrid();
    const cell = cellAt(table, "r1", "name");
    assert.deepEqual(cell.startEdit(), { kind: "started" });
    assert.deepEqual(cell.setDraft("Acme Inc"), { kind: "drafted" });
    assert.deepEqual(cell.endEdit({ kind: "commit", move: "down" }), {
      kind: "committed",
      written: { columnId: "name", rowId: "r1", value: "Acme Inc" },
    });
    assert.deepEqual(getFocus(table), { columnId: "name", rowId: "r2" });
    assert.deepEqual(cell.endEdit(COMMIT), { kind: "refused", reason: "not-editing" });
    assert.equal(writes.length, 1);
  });

  it("writes nothing on Escape, and the popover close after it is refused", () => {
    const { table, writes } = createEditGrid();
    const cell = cellAt(table, "r1", "name");
    cell.startEdit();
    cell.setDraft("Acme Inc");
    assert.deepEqual(cell.endEdit(CANCEL), { kind: "cancelled" });
    assert.deepEqual(cell.endEdit(getEditEndForClose("escape-key")), {
      kind: "refused",
      reason: "not-editing",
    });
    assert.deepEqual(writes, []);
    assert.equal(table.getCanUndo(), false);
  });

  it("writes nothing for an editor closed untouched, even after the value changed underneath", () => {
    const { table, writes } = createEditGrid();
    cellAt(table, "r1", "name").startEdit();
    const agentWrite = ROWS.map((row) =>
      row.id === "r1" ? { ...row, values: { ...row.values, name: "Acme (enriched)" } } : row,
    );
    table.setOptions((previous) => ({ ...previous, data: agentWrite }));
    assert.deepEqual(cellAt(table, "r1", "name").endEdit(COMMIT), {
      kind: "committed",
      written: null,
    });
    assert.deepEqual(writes, []);
  });

  it("commits the draft once when focus leaves the cell", () => {
    const { table, writes } = createEditGrid();
    const cell = cellAt(table, "r1", "name");
    cell.startEdit();
    cell.setDraft("Acme Inc");
    table.setFocusedCell("r2", "name");
    assert.equal(table.getEditSession(), null);

    cell.startEdit();
    cell.setDraft("Acme Corp");
    table.resetCellSelection(true);
    assert.equal(table.getEditSession(), null);
    assert.deepEqual(writes, [
      [{ columnId: "name", rowId: "r1", value: "Acme Inc" }],
      [{ columnId: "name", rowId: "r1", value: "Acme Corp" }],
    ]);
  });

  it("opens on the typed character", () => {
    const { table } = createEditGrid();
    const seed: EditSeed = { char: "z", kind: "typed" };
    cellAt(table, "r1", "name").startEdit(seed);
    assert.deepEqual(table.getEditSession()?.seed, { char: "z", kind: "typed" });
    assert.notEqual(table.getEditSession()?.seed, seed, "each session gets its own seed");
  });

  it("drops ranges and checked rows on open, and commits when a range appears mid-edit", () => {
    const { table, writes } = createEditGrid();
    table.setFocusedCell("r1", "name");
    table.extendCellSelectionTo({ columnId: "stage", rowId: "r2" });
    table.setRowSelection({ r2: true });
    const cell = cellAt(table, "r1", "name");
    cell.startEdit();
    assert.equal(table.getHasCellRangeSelection(), false);
    assert.equal(table.getIsSomeRowsSelected(), false);

    cell.setDraft("Acme Inc");
    table.extendCellSelectionTo({ columnId: "name", rowId: "r2" });
    assert.equal(table.getEditSession(), null);
    assert.deepEqual(writes, [[{ columnId: "name", rowId: "r1", value: "Acme Inc" }]]);
  });

  it("refuses another cell's draft and end", () => {
    const { table, writes } = createEditGrid();
    cellAt(table, "r1", "name").startEdit();
    const other = cellAt(table, "r2", "name");
    assert.deepEqual(other.setDraft("x"), { kind: "refused", reason: "other-cell" });
    assert.deepEqual(other.endEdit(COMMIT), { kind: "refused", reason: "other-cell" });
    assert.equal(other.getEditSession(), null);
    assert.notEqual(table.getEditSession(), null);
    assert.deepEqual(writes, []);
  });

  it("refuses to open a cell without an editor, leaving focus where it was", () => {
    const cases: { columnId: string; options?: GridOptions; reason: string }[] = [
      { columnId: "name", options: { readOnly: true }, reason: "read-only" },
      { columnId: "locked", reason: "read-only" },
      { columnId: "custom", reason: "read-only" },
      { columnId: "done", reason: "no-editor" },
    ];
    for (const { columnId, options, reason } of cases) {
      const { table } = createEditGrid(options);
      table.setFocusedCell("r2", "stage");
      assert.deepEqual(
        cellAt(table, "r1", columnId).startEdit(),
        { kind: "refused", reason },
        columnId,
      );
      assert.deepEqual(getFocus(table), { columnId: "stage", rowId: "r2" }, columnId);
      assert.equal(table.getEditSession(), null, columnId);
    }

    const { table } = createEditGrid();
    const cell = cellAt(table, "r1", "notes");
    cell.startEdit();
    cell.setDraft("Follow up");
    assert.deepEqual(cell.startEdit(), { kind: "refused", reason: "already-editing" });
    assert.deepEqual(table.getEditSession()?.draft, { kind: "value", value: "Follow up" });
  });

  it("writes a pick at once and ends; a pick of the stored value writes nothing", () => {
    const { table, writes } = createEditGrid();
    const cell = cellAt(table, "r1", "stage");
    cell.startEdit();
    assert.deepEqual(cell.endEdit({ kind: "pick", value: "won" }), {
      kind: "committed",
      written: { columnId: "stage", rowId: "r1", value: "won" },
    });
    assert.equal(table.getEditSession(), null);

    cell.startEdit();
    assert.deepEqual(cell.endEdit({ kind: "pick", value: "lead" }), {
      kind: "committed",
      written: null,
    });
    assert.deepEqual(writes, [[{ columnId: "stage", rowId: "r1", value: "won" }]]);
  });

  it("ends the edit before deleting rows: unwritten on its row, committed on another", async () => {
    const edited = createEditGrid();
    const cell = cellAt(edited.table, "r1", "name");
    cell.startEdit();
    cell.setDraft("Acme Inc");
    await edited.table.deleteRows(["r1"]);
    assert.equal(edited.table.getEditSession(), null);
    assert.deepEqual(edited.writes, []);

    const other = createEditGrid();
    const otherCell = cellAt(other.table, "r1", "name");
    otherCell.startEdit();
    otherCell.setDraft("Acme Inc");
    await other.table.deleteRows(["r2"]);
    assert.equal(other.table.getEditSession(), null);
    assert.deepEqual(other.writes, [[{ columnId: "name", rowId: "r1", value: "Acme Inc" }]]);
    assert.deepEqual(other.deletes, [["r2"]]);
  });

  it("keeps the stored number when the typed text isn't one, and writes a cleared one", () => {
    const { table, writes } = createEditGrid();
    const cell = cellAt(table, "r1", "amount");
    cell.startEdit();
    cell.setDraft(5);
    cell.resetDraft();
    assert.deepEqual(cell.endEdit(COMMIT), { kind: "committed", written: null });

    cell.startEdit();
    cell.setDraft(null);
    cell.endEdit(COMMIT);
    assert.deepEqual(writes, [[{ columnId: "amount", rowId: "r1", value: null }]]);
  });
});
