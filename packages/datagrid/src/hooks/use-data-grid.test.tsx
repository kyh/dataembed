import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { functionalUpdate } from "@tanstack/react-table";
import type { ColumnDef, OnChangeFn } from "@tanstack/react-table";
import { renderToStaticMarkup } from "react-dom/server";

import { moveColumnBy } from "../lib/data-grid-columns";
import type { DataGridFeatures } from "../lib/data-grid-features";
import type { GridView } from "../lib/view-layout";
import { useDataGrid } from "./use-data-grid";
import type { DataGridTable } from "./use-data-grid";

interface Row {
  id: string;
}

const utility = (id: string): ColumnDef<DataGridFeatures, Row> => ({
  cell: () => null,
  enableCellSelection: false,
  id,
});
const data = (id: string): ColumnDef<DataGridFeatures, Row> => ({ accessorKey: "id", id });

/** Select and open lead; add-field trails the attributes, so it isn't a leading column. */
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
    { attributeId: "name", hidden: false, pinned: "left", width: 240 },
    { attributeId: "domain", hidden: true },
    { attributeId: "arr", hidden: false, pinned: "right" },
  ],
  rowHeight: "medium",
  sorts: [{ attributeId: "arr", direction: "desc" }],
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

/** A grid laid out by `view`; `changed()` is the view after the grid's updates since. */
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
    const { state } = table.store;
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
        { attributeId: "name", hidden: false, pinned: "left", width: 240 },
        { attributeId: "domain", hidden: true, width: 1200 },
        { attributeId: "arr", hidden: false, pinned: "right" },
      ],
    });
  });

  it("lists every data column and drops ids it doesn't have", () => {
    const { changed, table } = gridOf({
      ...VIEW,
      columns: [{ attributeId: "gone", hidden: false }],
    });
    table.setColumnVisibility({ arr: false });
    assert.deepEqual(changed().columns, [
      { attributeId: "name", hidden: false },
      { attributeId: "domain", hidden: false },
      { attributeId: "arr", hidden: true },
    ]);
  });

  it("leaves pinned columns where they are", () => {
    const view: GridView = {
      ...VIEW,
      columns: [
        { attributeId: "name", hidden: false, pinned: "left" },
        { attributeId: "domain", hidden: false, pinned: "left" },
        { attributeId: "arr", hidden: false },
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
      sorts: [{ attributeId: "name", direction: "asc" }],
    });

    const denser = gridOf(VIEW);
    denser.table.setRowHeight("tall");
    assert.deepEqual(denser.changed(), { ...VIEW, rowHeight: "tall" });
  });
});
