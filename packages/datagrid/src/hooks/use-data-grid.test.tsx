import assert from "node:assert/strict";

import { functionalUpdate } from "@tanstack/react-table";
import type { ColumnDef, OnChangeFn } from "@tanstack/react-table";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "vitest";

import { moveColumnBy } from "../lib/data-grid-columns.ts";
import type { DataGridFeatures } from "../lib/data-grid-features.ts";
import type { GridView } from "../lib/view-layout.ts";
import { useDataGrid } from "./use-data-grid.ts";
import type { DataGridTable } from "./use-data-grid.ts";

interface Row {
  id: string;
}

const utility = (id: string) =>
  ({
    cell: () => null,
    enableCellSelection: false,
    id,
  }) satisfies ColumnDef<DataGridFeatures, Row>;

const data = (id: string) => ({ accessorKey: "id", id }) satisfies ColumnDef<DataGridFeatures, Row>;

const COLUMNS = [
  utility("select"),
  utility("open"),
  data("name"),
  data("domain"),
  data("arr"),
  utility("add-field"),
];

const VIEW: GridView = {
  columns: [
    { field: "name", hidden: false, pinned: "left", width: 240 },
    { field: "domain", hidden: true },
    { field: "arr", hidden: false, pinned: "right" },
  ],
  rowHeight: "medium",
  sorts: [{ field: "arr", direction: "desc" }],
};

interface GridProps {
  onTable: (table: DataGridTable<Row>) => void;
  onViewChange: OnChangeFn<GridView>;
  view: GridView;
}

const Grid = ({ onTable, onViewChange, view }: GridProps) => {
  const { table } = useDataGrid<Row>({
    columns: COLUMNS,
    data: [],
    getRowId: (row) => row.id,
    onViewChange,
    view,
  });

  onTable(table);

  return null;
};

const gridOf = (view: GridView) => {
  let current = view;
  let rendered: DataGridTable<Row> | undefined;
  renderToStaticMarkup(
    <Grid
      onTable={(table) => {
        rendered = table;
      }}
      onViewChange={(updater) => {
        current = functionalUpdate(updater, current);
      }}
      view={view}
    />,
  );
  assert.ok(rendered, "the grid rendered");

  return { changed: () => current, table: rendered };
};

describe("a grid laid out by a saved view", () => {
  it("orders, pins, sizes, hides and sorts by the view, utility columns first", () => {
    const { table } = gridOf(VIEW);
    const { state } = table;
    assert.deepEqual(state.columnOrder, ["select", "open", "name", "domain", "arr"]);
    assert.deepEqual(state.columnPinning, { end: ["arr"], start: ["select", "open", "name"] });
    assert.deepEqual(state.columnVisibility, { domain: false });
    assert.deepEqual(state.columnSizing, { name: 240 });
    assert.deepEqual(state.sorting, [{ desc: true, id: "arr" }]);
    assert.equal(state.rowHeight, "medium");
  });

  it("writes a column change back as the view's columns, clamped to what it keeps", () => {
    const { changed, table } = gridOf(VIEW);
    table.setColumnSizing((sizing) => ({ ...sizing, domain: 5000 }));
    assert.deepEqual(changed(), {
      ...VIEW,
      columns: [
        { field: "name", hidden: false, pinned: "left", width: 240 },
        { field: "domain", hidden: true, width: 1200 },
        { field: "arr", hidden: false, pinned: "right" },
      ],
    });
  });

  it("lists every data column and drops ids it doesn't have", () => {
    const { changed, table } = gridOf({
      ...VIEW,
      columns: [{ field: "gone", hidden: false }],
    });

    table.setColumnVisibility({ arr: false });
    assert.deepEqual(changed().columns, [
      { field: "name", hidden: false },
      { field: "domain", hidden: false },
      { field: "arr", hidden: true },
    ]);
  });

  it("leaves pinned columns where they are", () => {
    const view: GridView = {
      ...VIEW,
      columns: [
        { field: "name", hidden: false, pinned: "left" },
        { field: "domain", hidden: false, pinned: "left" },
        { field: "arr", hidden: false },
      ],
    };

    const { changed, table } = gridOf(view);
    moveColumnBy(table, "name", 1);
    assert.equal(changed(), view);
  });

  it("changes only the sorts on a sort, and only the row height on a density change", () => {
    const sorted = gridOf(VIEW);
    sorted.table.setSorting([{ desc: false, id: "name" }]);
    assert.deepEqual(sorted.changed(), {
      ...VIEW,
      sorts: [{ field: "name", direction: "asc" }],
    });

    const denser = gridOf(VIEW);
    denser.table.setRowHeight("tall");
    assert.deepEqual(denser.changed(), { ...VIEW, rowHeight: "tall" });
  });
});
