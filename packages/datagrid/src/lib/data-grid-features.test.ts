import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { constructTable, tableFeatures } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";

import { getColumnMoveTarget, moveColumnBy, SELECT_COLUMN_ID } from "./data-grid-columns";
import { CANCEL, COMMIT, getEditEndForClose } from "./data-grid-edit";
import type { EditSeed } from "./data-grid-edit";
import { dataGridFeatures } from "./data-grid-features";
import type { DataGridFeatures } from "./data-grid-features";
import { getCellRange } from "./data-grid-layout";
import type {
  CellPosition,
  CellUpdate,
  DataGridNotice,
  RowAddResult,
  RowsDeleteOutcome,
} from "./data-grid-types";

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
  /** What `onRowsDelete` answers, or throws (default `deleted`). */
  deleteAnswer?: RowsDeleteOutcome | Error;
  onRowAdd?: () => Promise<RowAddResult | null> | RowAddResult | null;
  readOnly?: boolean;
  rows?: TestRow[];
}

const createGrid = (options: GridOptions = {}) => {
  const writes: CellUpdate[][] = [];
  const deletes: string[][] = [];
  const notices: DataGridNotice[] = [];
  const focuses: CellPosition[] = [];
  const table = constructTable({
    columns: options.columns ?? COLUMNS,
    data: options.rows ?? ROWS,
    // Vanilla (non-React) reactivity, as `useTable` would install React's.
    features: tableFeatures({
      ...dataGridFeatures,
      coreReactivityFeature: storeReactivityBindings(),
    }),
    getRowId: (row) => row.id,
    onCellFocus: (cell) => {
      focuses.push(cell);
    },
    onCellsUpdate:
      options.canEditCells === false
        ? undefined
        : (updates) => {
            writes.push(updates);
          },
    onNotice: (notice) => {
      notices.push(notice);
    },
    onRowAdd: options.onRowAdd,
    onRowsDelete:
      options.canDeleteRows === false
        ? undefined
        : (rowIds) => {
            deletes.push(rowIds);
            const { deleteAnswer = "deleted" } = options;
            if (deleteAnswer instanceof Error) {
              throw deleteAnswer;
            }
            return deleteAnswer;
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
  return { deletes, focuses, notices, table, writes };
};

interface Gate<T> {
  readonly promise: Promise<T>;
  readonly reject: (failure: Error) => void;
  readonly resolve: (value: T) => void;
}

/** A promise the test settles when it chooses. */
const gate = <T>(): Gate<T> => {
  const settlers: { reject: (failure: Error) => void; resolve: (value: T) => void }[] = [];
  // oxlint-disable-next-line promise/avoid-new -- a handler the test answers when it chooses
  const promise = new Promise<T>((resolve, reject) => {
    settlers.push({ reject, resolve });
  });
  return {
    promise,
    reject: (failure) => {
      for (const settler of settlers) {
        settler.reject(failure);
      }
    },
    resolve: (value) => {
      for (const settler of settlers) {
        settler.resolve(value);
      }
    },
  };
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
    table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    table.select({ to: { columnId: "tags", rowId: "r1" }, type: "extend" });
    table.setCutCellGrid([[{ columnId: "name", rowId: "r2" }]]);
    table.clearSelectedCells();
    assert.deepEqual(writes, [
      [
        { columnId: "name", rowId: "r1", value: null },
        { columnId: "stage", rowId: "r1", value: null },
        { columnId: "tags", rowId: "r1", value: [] },
      ],
    ]);
    assert.equal(table.getSelection().kind, "none");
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

  it("holds the grid's one row add while it adds rows for a paste", async () => {
    const counts = { rowAdds: 0, rowsAdds: 0 };
    const { table, writes } = createGrid({
      onRowAdd: () => {
        counts.rowAdds += 1;
        return null;
      },
    });
    const rowsLoaded = gate<null>();
    table.setOptions((previous) => ({
      ...previous,
      onRowsAdd: async (count: number) => {
        counts.rowsAdds += 1;
        await rowsLoaded.promise;
        const added = Array.from({ length: count }, (_, index) => ({
          id: `new${index + 1}`,
          values: {},
        }));
        table.setOptions((current) => ({ ...current, data: [...current.data, ...added] }));
      },
    }));
    table.select({ anchor: { columnId: "name", rowId: "r2" }, type: "range" });
    table.setPasteDialog({ clipboardText: "a\nb\nc", open: true, rowsNeeded: 2 });

    const paste = table.pasteCells({ expandRows: true });
    assert.deepEqual(table.getRowAddStatus(), { count: 2, kind: "adding" });
    await table.addRow();
    await table.pasteCells({ expandRows: true });
    assert.deepEqual(counts, { rowAdds: 0, rowsAdds: 1 });

    rowsLoaded.resolve(null);
    await paste;
    assert.deepEqual(writes, [
      [
        { columnId: "name", rowId: "r2", value: "a" },
        { columnId: "name", rowId: "new1", value: "b" },
        { columnId: "name", rowId: "new2", value: "c" },
      ],
    ]);
    assert.deepEqual(table.getRowAddStatus(), { kind: "idle" });
    assert.equal(table.atoms.pasteDialog.get().open, false);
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
    assert.equal(await table.deleteRows(["r2", "missing", "r1"]), "deleted");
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
    assert.equal(await table.deleteRows(["r1"]), "kept");
    assert.deepEqual(deletes, []);
  });

  it("changes nothing when onRowsDelete keeps the rows", async () => {
    const { deletes, table } = createGrid({ deleteAnswer: "kept" });
    table.updateCells({ columnId: "name", rowId: "r1", value: "Acme Inc" });
    table.select({ anchor: { columnId: "stage", rowId: "r2" }, type: "range" });
    table.select({ checked: true, type: "all-rows" });
    const selection = table.getSelection();
    assert.equal(await table.deleteRows(["r1", "r2"]), "kept");
    assert.deepEqual(deletes, [["r1", "r2"]]);
    assert.equal(table.getCanUndo(), true);
    assert.equal(table.getSelection(), selection);
  });

  it("forgets the rows' undo steps, clears the selection and focuses the next row once deleted", async () => {
    const { table } = createGrid();
    table.updateCells({ columnId: "name", rowId: "r1", value: "Acme Inc" });
    table.select({ anchor: { columnId: "stage", rowId: "r1" }, type: "range" });
    table.select({ checked: true, type: "all-rows" });
    assert.equal(await table.deleteRows(["r1"]), "deleted");
    assert.equal(table.getCanUndo(), false);
    assert.deepEqual(table.getSelection(), {
      focus: { columnId: "stage", rowId: "r2" },
      kind: "none",
    });
  });

  it("keeps the rows and says so when onRowsDelete throws", async () => {
    const { notices, table } = createGrid({ deleteAnswer: new Error("offline") });
    table.updateCells({ columnId: "name", rowId: "r1", value: "Acme Inc" });
    notices.length = 0;
    assert.equal(await table.deleteRows(["r1", "r2"]), "kept");
    assert.deepEqual(notices, [{ message: "Couldn't delete 2 rows", variant: "error" }]);
    assert.equal(table.getCanUndo(), true);
  });
});

const SELECTION_COLUMNS: ColumnDef<DataGridFeatures, TestRow>[] = [
  { cell: () => "", enableCellSelection: false, id: SELECT_COLUMN_ID },
  ...COLUMNS.slice(0, 3),
];

const FOUR_ROWS: TestRow[] = ["r1", "r2", "r3", "r4"].map((id) => ({
  id,
  values: { name: `Name ${id}`, stage: "lead", tags: ["smb"] },
}));

const createSelectionGrid = (options: Omit<GridOptions, "columns" | "rows"> = {}) =>
  createGrid({ ...options, columns: SELECTION_COLUMNS, rows: FOUR_ROWS });

type SelectionTable = ReturnType<typeof createSelectionGrid>["table"];

const at = (rowId: string, columnId = "name"): CellPosition => ({ columnId, rowId });

const checkedRowIds = (table: SelectionTable) => {
  const selection = table.getSelection();
  return selection.kind === "rows" ? selection.rowIds : [];
};

const checkRow = (table: SelectionTable, rowId: string, extend = false) =>
  table.select({ cell: at(rowId, SELECT_COLUMN_ID), extend, type: "toggle-row" });

/** The data cells the selection highlights, as `row:column`. */
const highlighted = (table: SelectionTable) =>
  table
    .getRowModel()
    .rows.flatMap((row) =>
      ["name", "stage", "tags"]
        .filter((columnId) => table.getIsSelected(row.id, columnId))
        .map((columnId) => `${row.id}:${columnId}`),
    );

const cleared = (writes: CellUpdate[][]) =>
  writes.flat().map((update) => `${update.rowId}:${update.columnId}`);

describe("data grid selection", () => {
  it("reads a lone focus as nothing selected, and an extended range as exactly its rectangle", () => {
    const { table } = createSelectionGrid();
    table.select({ anchor: at("r1"), type: "range" });
    assert.deepEqual(table.getSelection(), { focus: at("r1"), kind: "none" });
    assert.deepEqual(highlighted(table), []);

    table.select({ to: at("r2", "stage"), type: "extend" });
    assert.equal(table.getSelection().kind, "cells");
    assert.deepEqual(highlighted(table), ["r1:name", "r1:stage", "r2:name", "r2:stage"]);
  });

  it("checks a row in place of ranges, and checks or unchecks a Shift run from the anchor row", () => {
    const { table } = createSelectionGrid();
    table.select({ anchor: at("r1"), focus: at("r2", "stage"), type: "range" });
    checkRow(table, "r1");
    assert.deepEqual(table.getSelection(), {
      focus: at("r1", SELECT_COLUMN_ID),
      kind: "rows",
      rowIds: ["r1"],
    });

    checkRow(table, "r3", true);
    assert.deepEqual(table.getSelection(), {
      focus: at("r3", SELECT_COLUMN_ID),
      kind: "rows",
      rowIds: ["r1", "r2", "r3"],
    });

    checkRow(table, "r2", true);
    assert.deepEqual(table.getSelection(), {
      focus: at("r2", SELECT_COLUMN_ID),
      kind: "rows",
      rowIds: ["r1"],
    });
  });

  it("selects every loaded data cell on Ctrl+A, unchecking the rows", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r2");
    table.select({ type: "all-cells" });
    assert.equal(table.getSelection().kind, "cells");
    assert.equal(table.getIsSelected("r2"), false);
    assert.equal(highlighted(table).length, 12);
  });

  it("keeps checked rows' cells as cells on Ctrl-click, adding the cell, then taking it out", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r1");
    checkRow(table, "r2");
    const rowCells = ["r1:name", "r1:stage", "r1:tags", "r2:name", "r2:stage", "r2:tags"];

    table.select({ cell: at("r4", "tags"), type: "toggle-cell" });
    assert.equal(table.getSelection().kind, "cells");
    assert.deepEqual(highlighted(table), [...rowCells, "r4:tags"]);

    table.select({ cell: at("r4", "tags"), type: "toggle-cell" });
    assert.deepEqual(highlighted(table), rowCells);
  });

  it("clears exactly what it highlights: checked rows, ranges, a Ctrl-click mix, or the focused cell", () => {
    const cases: [string, (table: SelectionTable) => void][] = [
      [
        "rows",
        (table) => {
          checkRow(table, "r2");
          checkRow(table, "r3");
        },
      ],
      [
        "cells",
        (table) => table.select({ anchor: at("r1"), focus: at("r2", "stage"), type: "range" }),
      ],
      [
        "a mix",
        (table) => {
          table.select({ anchor: at("r1"), focus: at("r3", "tags"), type: "range" });
          table.select({ cell: at("r2", "stage"), type: "toggle-cell" });
          table.select({ cell: at("r4"), type: "toggle-cell" });
        },
      ],
    ];
    for (const [name, setUp] of cases) {
      const { table, writes } = createSelectionGrid();
      setUp(table);
      const shown = highlighted(table);
      assert.ok(shown.length > 1, name);
      table.clearSelectedCells();
      assert.deepEqual(cleared(writes).toSorted(), shown.toSorted(), name);
    }

    const { table, writes } = createSelectionGrid();
    table.select({ anchor: at("r2", "stage"), type: "range" });
    assert.deepEqual(highlighted(table), []);
    table.clearSelectedCells();
    assert.deepEqual(cleared(writes), ["r2:stage"]);
  });

  it("keeps checked rows while focus moves or leaves; a range or a clear unchecks them", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r1");
    table.select({ cell: at("r3", "stage"), type: "focus" });
    assert.deepEqual(table.getSelection(), {
      focus: at("r3", "stage"),
      kind: "rows",
      rowIds: ["r1"],
    });
    table.select({ cell: null, type: "focus" });
    assert.deepEqual(table.getSelection(), { focus: null, kind: "rows", rowIds: ["r1"] });

    checkRow(table, "r2");
    table.select({ type: "clear" });
    assert.deepEqual(table.getSelection(), { focus: at("r2", SELECT_COLUMN_ID), kind: "none" });

    checkRow(table, "r2");
    table.select({ anchor: at("r4"), type: "range" });
    assert.deepEqual(table.getSelection(), { focus: at("r4"), kind: "none" });
  });

  it("drops a checked row that leaves the data, and reads none once none is left", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r1");
    checkRow(table, "r2");
    const withRows = (ids: string[]) =>
      table.setOptions((previous) => ({
        ...previous,
        data: FOUR_ROWS.filter((row) => ids.includes(row.id)),
      }));

    withRows(["r1", "r3", "r4"]);
    assert.deepEqual(checkedRowIds(table), ["r1"]);
    assert.equal(table.getIsSelected("r2"), false);
    withRows(["r3", "r4"]);
    assert.equal(table.getSelection().kind, "none");
  });

  it("ignores a raw cell selection write while rows are checked, and overwrites it on the next", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r1");
    const shown = highlighted(table);
    table.selectCellRange(getCellRange(at("r3"), at("r4", "tags")));
    table.setFocusedCell("r4", "name");
    assert.equal(table.getSelection().kind, "rows");
    assert.deepEqual(highlighted(table), shown);

    table.select({ cell: at("r2", "stage"), type: "focus" });
    assert.deepEqual(table.atoms.cellSelection.get(), [getCellRange(at("r2", "stage"))]);
    assert.deepEqual(highlighted(table), shown);
  });

  it("keeps the selection on a right-click inside it, and selects just the cell outside it", () => {
    const { table } = createSelectionGrid();
    table.select({ anchor: at("r1"), focus: at("r2", "stage"), type: "range" });
    const cells = table.getSelection();
    assert.equal(table.select({ cell: at("r2"), type: "target" }), cells);
    assert.deepEqual(table.select({ cell: at("r4", "tags"), type: "target" }), {
      focus: at("r4", "tags"),
      kind: "none",
    });

    checkRow(table, "r1");
    assert.equal(table.select({ cell: at("r1", "stage"), type: "target" }).kind, "rows");
    assert.deepEqual(table.select({ cell: at("r3"), type: "target" }), {
      focus: at("r3"),
      kind: "none",
    });
  });

  it("checks and unchecks every loaded row from the header, and does nothing without rows", () => {
    const { table } = createSelectionGrid();
    table.select({ checked: true, type: "all-rows" });
    assert.deepEqual(checkedRowIds(table), ["r1", "r2", "r3", "r4"]);
    table.select({ checked: false, type: "all-rows" });
    assert.equal(table.getSelection().kind, "none");

    const empty = createGrid({ columns: SELECTION_COLUMNS, rows: [] }).table;
    const before = empty.getSelection();
    assert.equal(empty.select({ checked: true, type: "all-rows" }), before);
  });

  it("returns the same selection until it changes, and writes nothing for an event that changes nothing", () => {
    const { table } = createSelectionGrid();
    assert.equal(table.getSelection(), table.getSelection());
    const focused = table.select({ anchor: at("r1"), type: "range" });
    assert.equal(table.getSelection(), focused);

    const stored = table.atoms.cellSelection.get();
    assert.equal(table.select({ cell: at("r1"), type: "focus" }), focused);
    assert.equal(table.select({ type: "clear" }), focused);
    assert.equal(table.atoms.cellSelection.get(), stored);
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

  it("drops ranges and checked rows on open, and commits when either appears mid-edit", () => {
    const { table, writes } = createEditGrid();
    const lone = { focus: { columnId: "name", rowId: "r1" }, kind: "none" };
    const cell = cellAt(table, "r1", "name");
    table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    table.select({ to: { columnId: "stage", rowId: "r2" }, type: "extend" });
    cell.startEdit();
    assert.deepEqual(table.getSelection(), lone);
    cell.setDraft("Acme Inc");
    table.select({ to: { columnId: "name", rowId: "r2" }, type: "extend" });
    assert.equal(table.getEditSession(), null);

    table.select({ checked: true, type: "all-rows" });
    cell.startEdit();
    assert.deepEqual(table.getSelection(), lone);
    cell.setDraft("Acme Corp");
    table.select({ checked: true, type: "all-rows" });
    assert.equal(table.getEditSession(), null);
    assert.deepEqual(writes, [
      [{ columnId: "name", rowId: "r1", value: "Acme Inc" }],
      [{ columnId: "name", rowId: "r1", value: "Acme Corp" }],
    ]);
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

describe("adding a row", () => {
  it("calls onRowAdd once for presses made while it runs, then is ready again", async () => {
    const answer = gate<RowAddResult | null>();
    const calls: number[] = [];
    const { focuses, table } = createGrid({
      onRowAdd: () => {
        calls.push(calls.length);
        return answer.promise;
      },
    });
    const first = table.addRow();
    await table.addRow();
    assert.equal(calls.length, 1);
    assert.deepEqual(table.getRowAddStatus(), { count: 1, kind: "adding" });

    answer.resolve({ rowId: "new1" });
    await first;
    assert.deepEqual(table.getRowAddStatus(), { kind: "idle" });
    assert.deepEqual(table.getSelection().focus, { columnId: "name", rowId: "new1" });
    assert.deepEqual(focuses, [{ columnId: "name", rowId: "new1" }]);
  });

  it("focuses the handler's column, else the first data column; the caller's column wins", async () => {
    const cases: [RowAddResult, { columnId?: string }, string][] = [
      [{ columnId: "stage", rowId: "new1" }, {}, "stage"],
      [{ rowId: "new1" }, {}, "name"],
      [{ columnId: "stage", rowId: "new1" }, { columnId: "tags" }, "tags"],
    ];
    for (const [added, options, columnId] of cases) {
      const { table } = createGrid({ onRowAdd: () => added });
      await table.addRow(options);
      assert.deepEqual(table.getSelection().focus, { columnId, rowId: "new1" });
    }
  });

  it("still focuses the new row when nothing was focused at the press", async () => {
    const { focuses, table } = createGrid({ onRowAdd: () => ({ rowId: "new1" }) });
    table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    table.select({ cell: null, type: "focus" });
    await table.addRow();
    assert.deepEqual(focuses, [{ columnId: "name", rowId: "new1" }]);
  });

  it("leaves focus where the person moved it, or an open editor, while the row was being added", async () => {
    const moved = gate<RowAddResult | null>();
    const elsewhere = createGrid({ onRowAdd: () => moved.promise });
    elsewhere.table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    const movedAdd = elsewhere.table.addRow();
    elsewhere.table.select({ cell: { columnId: "name", rowId: "r2" }, type: "focus" });
    moved.resolve({ rowId: "new1" });
    await movedAdd;
    assert.deepEqual(elsewhere.table.getSelection().focus, { columnId: "name", rowId: "r2" });
    assert.deepEqual(elsewhere.focuses, []);

    const edited = gate<RowAddResult | null>();
    const editing = createGrid({ onRowAdd: () => edited.promise });
    editing.table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    const editedAdd = editing.table.addRow();
    cellAt(editing.table, "r1", "name").startEdit();
    edited.resolve({ rowId: "new1" });
    await editedAdd;
    assert.deepEqual(editing.table.getEditSession()?.cell, { columnId: "name", rowId: "r1" });
    assert.deepEqual(editing.focuses, []);
  });

  it("keeps focus and is ready again when the handler returns null or throws; the next press calls it again", async () => {
    const answers: (RowAddResult | null | Error)[] = [null, new Error("offline")];
    const calls: number[] = [];
    const { focuses, table } = createGrid({
      onRowAdd: () => {
        calls.push(calls.length);
        const answer = answers.shift() ?? null;
        return answer instanceof Error ? Promise.reject(answer) : answer;
      },
    });
    table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    await table.addRow();
    await table.addRow();
    assert.equal(calls.length, 2);
    assert.deepEqual(table.getRowAddStatus(), { kind: "idle" });
    assert.deepEqual(table.getSelection().focus, { columnId: "name", rowId: "r1" });
    assert.deepEqual(focuses, []);
  });

  it("is unavailable without onRowAdd or in a read-only grid; addRow calls nothing", async () => {
    assert.deepEqual(createGrid().table.getRowAddStatus(), { kind: "unavailable" });
    const calls: number[] = [];
    for (const options of [{ readOnly: true }, { canEditCells: false }]) {
      const { table } = createGrid({
        ...options,
        onRowAdd: () => {
          calls.push(calls.length);
          return null;
        },
      });
      assert.deepEqual(table.getRowAddStatus(), { kind: "unavailable" });
      await table.addRow();
    }
    assert.deepEqual(calls, []);
  });
});
