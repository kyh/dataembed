import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { constructTable, tableFeatures } from "@tanstack/react-table";
import type { ColumnDef } from "@tanstack/react-table";
import { storeReactivityBindings } from "@tanstack/table-core/store-reactivity-bindings";

import { getDisplayColumns } from "../../lib/data-grid-columns";
import { dataGridFeatures } from "../../lib/data-grid-features";
import type { DataGridFeatures } from "../../lib/data-grid-features";
import { getBodyColumnLayouts, getColumnLayoutKey } from "./data-grid-column-cell";

interface Row {
  id: string;
}

const column = (id: string, size: number): ColumnDef<DataGridFeatures, Row> => ({
  accessorKey: "id",
  id,
  size,
});

/** Name in the middle, then two columns pinned to the end: owner before stage. */
const createTable = () =>
  constructTable({
    columns: [column("name", 200), column("owner", 120), column("stage", 100)],
    data: [{ id: "r1" }],
    features: tableFeatures({
      ...dataGridFeatures,
      coreReactivityFeature: storeReactivityBindings(),
    }),
    getRowId: (row) => row.id,
    initialState: { columnPinning: { end: ["owner", "stage"], start: [] } },
  });

describe("body column layouts", () => {
  it("place each cell by its width and pin, and re-key when a pinned neighbour resizes", () => {
    const table = createTable();
    const layouts = getBodyColumnLayouts(getDisplayColumns(table));
    const key = getColumnLayoutKey(getDisplayColumns(table));
    assert.equal(layouts.get("name")?.style.width, 200);
    assert.equal(layouts.get("owner")?.style.insetInlineEnd, "100px");
    assert.equal(layouts.get("stage")?.style.insetInlineEnd, "0px");

    table.setColumnSizing({ stage: 160 });
    const columns = getDisplayColumns(table);
    assert.notEqual(getColumnLayoutKey(columns), key);
    assert.equal(getBodyColumnLayouts(columns).get("owner")?.style.insetInlineEnd, "160px");
  });
});
