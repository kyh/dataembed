import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/value/value-schema";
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
  addRowsAt?: "end" | "start";
  addsAtMost?: number;
  canDeleteRows?: boolean;
  canEditCells?: boolean;
  columns?: ColumnDef<DataGridFeatures, TestRow>[];
  deleteAnswer?: RowsDeleteOutcome | Error;
  holdRowsAdd?: boolean;
  maxRowsAdd?: number;
  onRowAdd?: () => Promise<RowAddResult | null> | RowAddResult | null;
  readOnly?: boolean;
  rows?: TestRow[];
  rowsAddFailure?: Error;
}

interface Gate<T> {
  readonly promise: Promise<T>;
  readonly reject: (failure: Error) => void;
  readonly resolve: (value: T) => void;
}

const gate = <T>() => {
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
  } satisfies Gate<T>;
};

const createClipboard = () => {
  const clipboard = {
    readText: () => Promise.resolve(clipboard.text),
    text: "",
    writeText: (text: string) => {
      clipboard.text = text;

      return Promise.resolve();
    },
  };

  return clipboard;
};

const createGrid = (options: GridOptions = {}) => {
  const writes: CellUpdate[][] = [];
  const deletes: string[][] = [];
  const notices: DataGridNotice[] = [];
  const focuses: CellPosition[] = [];
  const rowsAdds: number[] = [];
  const clipboard = createClipboard();
  const rowsAddHold = gate<null>();

  const table = constructTable({
    clipboard,
    columns: options.columns ?? COLUMNS,
    data: options.rows ?? ROWS,
    features: tableFeatures({
      ...dataGridFeatures,
      coreReactivityFeature: storeReactivityBindings(),
    }),
    getRowId: (row) => row.id,
    maxRowsAdd: options.maxRowsAdd,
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
    const onRowsAdd = async (count: number) => {
      rowsAdds.push(count);

      if (options.holdRowsAdd) {
        await rowsAddHold.promise;
      }

      if (options.rowsAddFailure) {
        throw options.rowsAddFailure;
      }

      const added = Array.from(
        { length: Math.min(count, options.addsAtMost ?? count) },
        (_, i) => ({
          id: `new${i + 1}`,
          values: {},
        }),
      );

      const { data } = table.options;
      table.setOptions((previous) => ({
        ...previous,
        data: addRowsAt === "start" ? [...added, ...data] : [...data, ...added],
      }));

      return added.map((row) => row.id);
    };

    table.setOptions((previous) => ({ ...previous, onRowsAdd }));
  }

  const release = () => rowsAddHold.resolve(null);

  return { clipboard, deletes, focuses, notices, release, rowsAdds, table, writes };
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

  it("clears the selected cells to each variant's empty value, then the range and cut", async () => {
    const { notices, table, writes } = createGrid();
    table.select({ anchor: { columnId: "name", rowId: "r2" }, type: "range" });
    await table.cutSelectedCells();
    table.select({ anchor: { columnId: "name", rowId: "r1" }, type: "range" });
    table.select({ to: { columnId: "tags", rowId: "r1" }, type: "extend" });
    table.clearSelectedCells();
    assert.deepEqual(writes, [
      [
        { columnId: "name", rowId: "r1", value: null },
        { columnId: "stage", rowId: "r1", value: null },
        { columnId: "tags", rowId: "r1", value: [] },
      ],
    ]);
    assert.equal(table.getSelection().kind, "none");
    assert.equal(table.getCutColumnIds("r2"), undefined);
    assert.deepEqual(notices, [
      { message: "1 cell cut: paste to move, Esc to cancel", variant: "success" },
      { message: "3 cells cleared", variant: "success" },
    ]);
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
});

type TestGrid = ReturnType<typeof createGrid>;

const LAST_ROW_NAME: CellPosition = { columnId: "name", rowId: "r2" };

const askBelowLastRow = async (options: GridOptions = {}) => {
  const grid = createGrid(options);
  grid.table.select({ anchor: LAST_ROW_NAME, type: "range" });
  grid.clipboard.text = "a\nb\nc";

  return { ...grid, asked: await grid.table.pasteCells() };
};

const applied = (counts: {
  moved?: boolean;
  pasted: number;
  skipped?: number;
  unplaced?: number;
}) => ({
  kind: "applied",
  moved: counts.moved ?? false,
  pastedCount: counts.pasted,
  skippedCount: counts.skipped ?? 0,
  unplacedCount: counts.unplaced ?? 0,
});

const lastNotice = ({ notices }: TestGrid) => notices.at(-1)?.message;

const INTO_NEW_ROWS: CellUpdate[][] = [
  [
    { columnId: "name", rowId: "r2", value: "a" },
    { columnId: "name", rowId: "new1", value: "b" },
    { columnId: "name", rowId: "new2", value: "c" },
  ],
];

describe("paste overflow", () => {
  it("asks, then adds the missing rows and pastes into them", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end" });
    assert.deepEqual(grid.asked, { kind: "confirming", rowsNeeded: 2, rowsToAdd: 2 });
    assert.equal(grid.table.atoms.paste.get().status, "confirming");

    assert.deepEqual(await grid.table.confirmPaste("add-rows"), applied({ pasted: 3 }));
    assert.deepEqual(grid.writes, INTO_NEW_ROWS);
    assert.deepEqual(grid.rowsAdds, [2]);
    assert.equal(grid.table.atoms.paste.get().status, "idle");
    assert.equal(lastNotice(grid), "3 cells pasted");
  });

  it("still starts at the anchor row when new rows land above it, and says what didn't fit", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "start" });
    assert.deepEqual(
      await grid.table.confirmPaste("add-rows"),
      applied({ pasted: 1, unplaced: 2 }),
    );
    assert.deepEqual(grid.writes, [[{ columnId: "name", rowId: "r2", value: "a" }]]);
    assert.equal(lastNotice(grid), "1 cell pasted, 2 didn't fit");
  });

  it("adds rows once on a double Continue, holding the grid's one row add meanwhile", async () => {
    const rowAdds: number[] = [];

    const grid = await askBelowLastRow({
      addRowsAt: "end",
      holdRowsAdd: true,
      onRowAdd: () => {
        rowAdds.push(rowAdds.length);

        return null;
      },
    });

    const first = grid.table.confirmPaste("add-rows");
    assert.deepEqual(await grid.table.confirmPaste("add-rows"), {
      kind: "refused",
      reason: "busy",
    });
    assert.deepEqual(grid.table.getRowAddStatus(), { count: 2, kind: "adding" });
    await grid.table.addRow();
    assert.deepEqual(rowAdds, []);

    grid.release();
    assert.deepEqual(await first, applied({ pasted: 3 }));
    assert.deepEqual(grid.rowsAdds, [2]);
    assert.deepEqual(grid.writes, INTO_NEW_ROWS);
    assert.deepEqual(grid.table.getRowAddStatus(), { kind: "idle" });
  });

  it("backs out while adding: nothing is pasted, and the rows left empty are named", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end", holdRowsAdd: true });
    const adding = grid.table.confirmPaste("add-rows");
    grid.table.cancelPaste();
    assert.equal(grid.table.atoms.paste.get().status, "idle");

    grid.release();
    assert.deepEqual(await adding, { addedRowCount: 2, kind: "cancelled" });
    assert.deepEqual(grid.writes, []);
    assert.equal(lastNotice(grid), "Paste cancelled; 2 new rows left empty");
  });

  it("lets a cancelled run neither write nor touch the paste that followed it", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end", holdRowsAdd: true });
    const stale = grid.table.confirmPaste("add-rows");
    grid.table.cancelPaste();
    const next = await grid.table.pasteCells();
    assert.equal(next.kind, "confirming");

    grid.release();
    assert.deepEqual(await stale, { addedRowCount: 2, kind: "cancelled" });
    assert.equal(grid.table.atoms.paste.get().status, "confirming");
    assert.deepEqual(grid.writes, []);
  });

  it("pastes into the rows added at once when fewer are added than asked", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end", addsAtMost: 1 });
    const startedAt = performance.now();
    assert.deepEqual(
      await grid.table.confirmPaste("add-rows"),
      applied({ pasted: 2, unplaced: 1 }),
    );
    assert.ok(performance.now() - startedAt < 1000, "no wait for rows that never come");
    assert.equal(lastNotice(grid), "2 cells pasted, 1 didn't fit");
  });

  it("offers and adds no more than maxRowsAdd", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end", maxRowsAdd: 1 });
    assert.deepEqual(grid.asked, { kind: "confirming", rowsNeeded: 2, rowsToAdd: 1 });
    await grid.table.confirmPaste("add-rows");
    assert.deepEqual(grid.rowsAdds, [1]);
  });

  it("pastes only what fits on Keep current rows", async () => {
    const grid = await askBelowLastRow({ addRowsAt: "end" });
    assert.deepEqual(
      await grid.table.confirmPaste("keep-rows"),
      applied({ pasted: 1, unplaced: 2 }),
    );
    assert.deepEqual(grid.writes, [[{ columnId: "name", rowId: "r2", value: "a" }]]);
    assert.deepEqual(grid.rowsAdds, []);
  });

  it("pastes what fits without asking when rows can't be added", async () => {
    const grid = await askBelowLastRow();
    assert.deepEqual(grid.asked, applied({ pasted: 1, unplaced: 2 }));
    assert.deepEqual(grid.writes, [[{ columnId: "name", rowId: "r2", value: "a" }]]);
  });

  it("refuses an answer when nothing is asking", async () => {
    const { table, writes } = createGrid({ addRowsAt: "end" });
    assert.deepEqual(await table.confirmPaste("add-rows"), {
      kind: "refused",
      reason: "nothing-waiting",
    });
    assert.deepEqual(writes, []);
  });

  it("closes the dialog and keeps the cut when adding rows fails, leaving the toast to the host", async () => {
    const grid = createGrid({ addRowsAt: "end", rowsAddFailure: new Error("offline") });
    grid.table.select({ anchor: { columnId: "stage", rowId: "r1" }, type: "range" });
    await grid.table.cutSelectedCells();
    grid.clipboard.text = "a\nb\nc";
    grid.table.select({ anchor: LAST_ROW_NAME, type: "range" });
    await grid.table.pasteCells();
    const notices = grid.notices.length;

    assert.deepEqual(await grid.table.confirmPaste("add-rows"), {
      kind: "failed",
      message: "offline",
      step: "add-rows",
    });
    assert.equal(grid.table.atoms.paste.get().status, "idle");
    assert.equal(grid.notices.length, notices);
    assert.deepEqual([...(grid.table.getCutColumnIds("r1") ?? [])], ["stage"]);
  });

  it("says so when the clipboard is empty", async () => {
    const grid = createGrid();
    grid.table.select({ anchor: LAST_ROW_NAME, type: "range" });
    assert.deepEqual(await grid.table.pasteCells(), {
      kind: "refused",
      reason: "empty-clipboard",
    });
    assert.equal(lastNotice(grid), "The clipboard has no text to paste");
  });
});

const pasteInto = async (rowId: string, columnId: string, text: string) => {
  const grid = createGrid({ columns: NUMBER_COLUMNS });
  grid.table.setFocusedCell(rowId, columnId);
  grid.clipboard.text = text;
  await grid.table.pasteCells();

  return grid;
};

describe("paste over a number", () => {
  it("writes nothing for that number written another way, and says nothing was pasted", async () => {
    const { notices, writes } = await pasteInto("r2", "amount", "1234567890.1234560");
    assert.deepEqual(writes, []);
    assert.deepEqual(notices, []);
  });

  it("writes a number one digit away, past what a double holds", async () => {
    const { writes } = await pasteInto("r2", "amount", "1234567890.12345600000000000001");
    assert.deepEqual(writes, [
      [{ columnId: "amount", rowId: "r2", value: "1234567890.12345600000000000001" }],
    ]);
  });
});

const R1_NAME: CellPosition = { columnId: "name", rowId: "r1" };

const cutThenFocus = async (
  grid: TestGrid,
  from: CellPosition,
  at: CellPosition,
  to?: CellPosition,
) => {
  grid.table.select({ anchor: from, focus: to, type: "range" });
  await grid.table.cutSelectedCells();
  grid.table.select({ anchor: at, type: "range" });
};

describe("cut and paste", () => {
  it("moves the cut: one write of the paste and the cleared source, then the cut ends", async () => {
    const grid = createGrid();
    await cutThenFocus(grid, R1_NAME, LAST_ROW_NAME);
    assert.deepEqual(await grid.table.pasteCells(), applied({ moved: true, pasted: 1 }));
    assert.deepEqual(grid.writes, [
      [
        { columnId: "name", rowId: "r2", value: "Acme" },
        { columnId: "name", rowId: "r1", value: null },
      ],
    ]);
    assert.equal(lastNotice(grid), "1 cell moved");
    assert.equal(grid.table.getCutColumnIds("r1"), undefined);
  });

  it("pastes other text as a copy, leaving the cut cells alone, and ends the cut", async () => {
    const grid = createGrid();
    await cutThenFocus(grid, R1_NAME, LAST_ROW_NAME);
    grid.clipboard.text = "Initech";
    assert.deepEqual(await grid.table.pasteCells(), applied({ pasted: 1 }));
    assert.deepEqual(grid.writes, [[{ columnId: "name", rowId: "r2", value: "Initech" }]]);
    assert.equal(grid.table.getCutColumnIds("r1"), undefined);
  });

  it("keeps a source edited since the cut, and clears the unchanged ones", async () => {
    const grid = createGrid();
    await cutThenFocus(grid, R1_NAME, LAST_ROW_NAME, { columnId: "stage", rowId: "r1" });
    grid.table.setOptions((previous) => ({
      ...previous,
      data: ROWS.map((row) =>
        row.id === "r1" ? { ...row, values: { ...row.values, name: "Acme (enriched)" } } : row,
      ),
    }));
    await grid.table.pasteCells();
    assert.deepEqual(grid.writes, [
      [
        { columnId: "name", rowId: "r2", value: "Acme" },
        { columnId: "stage", rowId: "r2", value: "lead" },
        { columnId: "stage", rowId: "r1", value: null },
      ],
    ]);
  });

  it("marks the cut columns per row until Escape cancels the cut, after which a paste copies", async () => {
    const grid = createGrid();
    await cutThenFocus(grid, R1_NAME, LAST_ROW_NAME, { columnId: "stage", rowId: "r1" });
    const marked = grid.table.getCutColumnIds("r1");
    assert.deepEqual([...(marked ?? [])], ["name", "stage"]);
    assert.equal(grid.table.getCutColumnIds("r1"), marked, "the same set while the cut lasts");
    assert.equal(grid.table.getCutColumnIds("r2"), undefined);

    assert.equal(grid.table.cancelCut(), true);
    assert.equal(grid.table.cancelCut(), false);
    assert.deepEqual(await grid.table.pasteCells(), applied({ pasted: 2 }));
    assert.deepEqual(grid.writes, [
      [
        { columnId: "name", rowId: "r2", value: "Acme" },
        { columnId: "stage", rowId: "r2", value: "lead" },
      ],
    ]);
  });

  it("pastes a copied multi-line cell back as one cell, below the copy's first row too", async () => {
    const grid = createGrid({
      rows: [
        { id: "r1", values: { name: "Acme" } },
        { id: "r2", values: { name: 'Two\nlines, one "quoted"' } },
        { id: "r3", values: { name: null } },
        { id: "r4", values: { name: null } },
      ],
    });

    grid.table.select({ anchor: R1_NAME, focus: LAST_ROW_NAME, type: "range" });
    await grid.table.copySelectedCells();
    grid.table.select({ anchor: { columnId: "name", rowId: "r3" }, type: "range" });
    assert.deepEqual(await grid.table.pasteCells(), applied({ pasted: 2 }));
    assert.deepEqual(grid.writes, [
      [
        { columnId: "name", rowId: "r3", value: "Acme" },
        { columnId: "name", rowId: "r4", value: 'Two\nlines, one "quoted"' },
      ],
    ]);
  });

  it("ends the cut on a copy", async () => {
    const grid = createGrid();
    await cutThenFocus(grid, R1_NAME, { columnId: "stage", rowId: "r2" });
    await grid.table.copySelectedCells();
    assert.equal(grid.table.getCutColumnIds("r1"), undefined);
  });

  it("cuts and clears nothing in a read-only grid", async () => {
    const grid = createGrid({ readOnly: true });
    grid.table.select({ anchor: R1_NAME, type: "range" });
    await grid.table.cutSelectedCells();
    assert.equal(grid.table.atoms.pendingCut.get(), null);
    assert.equal(grid.clipboard.text, "");
    grid.table.clearSelectedCells();
    assert.deepEqual(grid.writes, []);
    assert.deepEqual(grid.notices, []);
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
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
    table.select({ anchor: { columnId: "stage", rowId: "r2" }, type: "range" });
    table.select({ checked: true, type: "all-rows" });
    const selection = table.getSelection();
    assert.equal(await table.deleteRows(["r1", "r2"]), "kept");
    assert.deepEqual(deletes, [["r1", "r2"]]);
    assert.equal(table.getSelection(), selection);
  });

  it("clears the selection and focuses the next row once deleted", async () => {
    const { table } = createGrid();
    table.select({ anchor: { columnId: "stage", rowId: "r1" }, type: "range" });
    table.select({ checked: true, type: "all-rows" });
    assert.equal(await table.deleteRows(["r1"]), "deleted");
    assert.deepEqual(table.getSelection(), {
      focus: { columnId: "stage", rowId: "r2" },
      kind: "none",
    });
  });

  it("keeps the rows and says so when onRowsDelete throws", async () => {
    const { notices, table } = createGrid({ deleteAnswer: new Error("offline") });
    assert.equal(await table.deleteRows(["r1", "r2"]), "kept");
    assert.deepEqual(notices, [{ message: "Couldn't delete 2 rows", variant: "error" }]);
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

const at = (rowId: string, columnId = "name") => ({ columnId, rowId });

const checkedRowIds = (table: SelectionTable) => {
  const selection = table.getSelection();

  return selection.kind === "rows" ? selection.rowIds : [];
};

const checkRow = (table: SelectionTable, rowId: string, extend = false) =>
  table.select({ cell: at(rowId, SELECT_COLUMN_ID), extend, type: "toggle-row" });

const highlighted = (table: SelectionTable) =>
  table
    .getRowModel()
    .rows.flatMap((row) =>
      ["name", "stage", "tags"].flatMap((columnId) =>
        table.getIsSelected(row.id, columnId) ? [`${row.id}:${columnId}`] : [],
      ),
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

  it("fills exactly what it highlights, leaving the cells between untouched and the selection put", async () => {
    const cases: [string, (table: SelectionTable) => void, string[]][] = [
      [
        "a Ctrl-click pair",
        (table) => {
          table.select({ anchor: at("r1"), type: "range" });
          table.select({ cell: at("r3"), type: "toggle-cell" });
        },
        ["r1:name", "r3:name"],
      ],
      [
        "a range with a cell taken out",
        (table) => {
          table.select({ anchor: at("r1"), focus: at("r3"), type: "range" });
          table.select({ cell: at("r2"), type: "toggle-cell" });
        },
        ["r1:name", "r3:name"],
      ],
      [
        "checked rows apart",
        (table) => {
          checkRow(table, "r1");
          checkRow(table, "r4");
          table.select({ cell: at("r2"), type: "focus" });
        },
        ["r1:name", "r4:name"],
      ],
      [
        "a range",
        (table) => table.select({ anchor: at("r1"), focus: at("r3"), type: "range" }),
        ["r1:name", "r2:name", "r3:name"],
      ],
    ];

    for (const [name, setUp, filled] of cases) {
      const grid = createSelectionGrid();
      setUp(grid.table);
      const shown = highlighted(grid.table);
      grid.clipboard.text = "Initech";
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await grid.table.pasteCells();
      assert.deepEqual(cleared(grid.writes), filled, name);
      assert.ok(
        grid.writes.flat().every((update) => update.value === "Initech"),
        name,
      );
      assert.deepEqual(highlighted(grid.table), shown, name);
    }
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

  it("checks a row a refetch brings back, unless the selection changed while it was gone", () => {
    const { table } = createSelectionGrid();
    checkRow(table, "r1");
    checkRow(table, "r2");

    const withRows = (ids: string[]) =>
      table.setOptions((previous) => ({
        ...previous,
        data: FOUR_ROWS.filter((row) => ids.includes(row.id)),
      }));

    withRows(["r1", "r3", "r4"]);
    withRows(["r1", "r2", "r3", "r4"]);
    assert.deepEqual(checkedRowIds(table), ["r1", "r2"]);

    withRows(["r1", "r3", "r4"]);
    checkRow(table, "r3");
    withRows(["r1", "r2", "r3", "r4"]);
    assert.deepEqual(checkedRowIds(table), ["r1", "r3"]);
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
    assert.equal(first.atoms.rowHeight.get(), "tall");
    assert.equal(second.atoms.rowHeight.get(), "short");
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

  it("leaves pinned columns where they are and moves the rest around them", () => {
    const { table } = createGrid();
    table.getColumn("name")?.pin("start");
    table.getColumn("tags")?.pin("start");
    assert.equal(getColumnMoveTarget(table, "name", 1), null);
    moveColumnBy(table, "name", 1);
    assert.deepEqual(
      table.getPinnedVisibleLeafColumns("start").map((column) => column.id),
      ["name", "tags"],
    );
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

  it("says why it kept the stored value when the text read as none, however the edit closed", () => {
    const grid = createEditGrid();
    const { table, writes } = grid;
    const cell = cellAt(table, "r1", "amount");
    const problem = "Amount: enter a number like 12000 or 0.5";
    cell.startEdit();
    cell.setUnreadableDraft(problem);
    assert.deepEqual(cell.endEdit(COMMIT), { kind: "committed", written: null });
    assert.deepEqual(grid.notices.at(-1), { message: problem, variant: "error" });

    cell.startEdit();
    cell.setUnreadableDraft(problem);
    table.setFocusedCell("r2", "amount");
    assert.equal(table.getEditSession(), null);
    assert.equal(grid.notices.length, 2, "a click on another cell says it too");

    cell.startEdit();
    cell.setUnreadableDraft(problem);
    cell.endEdit(CANCEL);
    assert.equal(grid.notices.length, 2, "Escape is the person's own choice");
    assert.deepEqual(writes, []);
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await table.addRow();
    }

    assert.deepEqual(calls, []);
  });
});
