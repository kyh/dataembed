import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ViewColumn } from "@repo/contract/crm/view-schema";

import { getGridColumnLayout, getSortingState, getSortItems, getViewColumns } from "./view-layout";

const COLUMNS: ViewColumn[] = [
  { attributeId: "name", hidden: false, pinned: "left", width: 240 },
  { attributeId: "domain", hidden: true },
  { attributeId: "arr", hidden: false, pinned: "right" },
];

describe("view layout", () => {
  it("turns view columns into grid layout state", () => {
    const layout = getGridColumnLayout(COLUMNS, { trailingColumnIds: ["actions"] });
    assert.deepEqual(layout.columnOrder, ["select", "name", "domain", "arr"]);
    assert.deepEqual(layout.columnPinning, { end: ["arr", "actions"], start: ["select", "name"] });
    assert.deepEqual(layout.columnVisibility, { domain: false });
    assert.deepEqual(layout.columnSizing, { name: 240 });
  });

  it("round-trips grid layout back into view columns", () => {
    const layout = getGridColumnLayout(COLUMNS);
    assert.deepEqual(getViewColumns(layout, ["name", "domain", "arr"]), COLUMNS);
  });

  it("appends unlisted attributes, drops unknown ids and clamps widths", () => {
    const layout = getGridColumnLayout([{ attributeId: "gone", hidden: false }]);
    layout.columnSizing.name = 5000;
    assert.deepEqual(getViewColumns(layout, ["name"]), [
      { attributeId: "name", hidden: false, width: 1200 },
    ]);
  });

  it("maps sorts both ways", () => {
    const sorts = [
      { attributeId: "arr", direction: "desc" as const },
      { attributeId: "name", direction: "asc" as const },
    ];
    assert.deepEqual(getSortingState(sorts), [
      { desc: true, id: "arr" },
      { desc: false, id: "name" },
    ]);
    assert.deepEqual(getSortItems(getSortingState(sorts)), sorts);
  });
});
