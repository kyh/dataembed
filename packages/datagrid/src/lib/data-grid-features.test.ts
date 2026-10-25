import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import { constructTable, tableFeatures } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";

import { getColumnMoveTarget, moveColumnBy } from "./data-grid-columns";
import { dataGridFeatures } from "./data-grid-features";
import type { DataGridFeatures } from "./data-grid-features";
import type { CellUpdate } from "./data-grid-types";

interface TestRow {
  id: string;
  values: Record<string, JsonValue>;
}

const ROWS: TestRow[] = [
  { id: "r1", values: { name: "Acme", stage: "lead", tags: ["smb"] } },
  { id: "r2", values: { name: "Globex", stage: "won", tags: [] } },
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

const createGrid = (options: { readOnly?: boolean } = {}) => {
  const writes: CellUpdate[][] = [];
  const table = constructTable({
    columns: COLUMNS,
    data: ROWS,
    enableSearch: true,
    // Vanilla (non-React) reactivity, as `useTable` would install React's.
    features: tableFeatures({
      ...dataGridFeatures,
      coreReactivityFeature: storeReactivityBindings(),
    }),
    getRowId: (row) => row.id,
    onCellsUpdate: (updates) => {
      writes.push(updates);
    },
    readOnly: options.readOnly,
  });
  return { table, writes };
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

  it("clears cells to each variant's empty value", () => {
    const { table, writes } = createGrid();
    table.clearCells([
      { columnId: "name", rowId: "r1" },
      { columnId: "tags", rowId: "r1" },
    ]);
    assert.deepEqual(writes, [
      [
        { columnId: "name", rowId: "r1", value: null },
        { columnId: "tags", rowId: "r1", value: [] },
      ],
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
});

describe("data grid state", () => {
  it("keeps state per table instance", () => {
    const first = createGrid().table;
    const second = createGrid().table;
    first.setRowHeight("tall");
    assert.equal(first.getRowHeight(), "tall");
    assert.equal(second.getRowHeight(), "short");
  });

  it("finds search matches across data columns", () => {
    const { table } = createGrid();
    table.openSearch();
    table.setSearchQuery("glob");
    assert.deepEqual(table.getSearchMatches(), [
      { columnId: "name", rowId: "r2" },
      { columnId: "custom", rowId: "r2" },
    ]);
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
