import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { functionalUpdate } from "@tanstack/react-table";

import type { GridView } from "./view-layout.ts";
import { getViewHandlers, getViewState } from "./view-layout.ts";

const IDS = { fieldIds: ["name", "domain", "arr"], leadingColumnIds: ["select", "open"] };

const VIEW: GridView = {
  columns: [
    { field: "name", hidden: false, pinned: "left", width: 240 },
    { field: "domain", hidden: true },
    { field: "arr", hidden: false, pinned: "right" },
  ],
  rowHeight: "medium",
  sorts: [{ field: "arr", direction: "desc" }],
};

const handlersOn = (view: GridView) => {
  let current = view;

  const handlers = getViewHandlers((updater) => {
    current = functionalUpdate(updater, current);
  }, IDS);

  return { changed: () => current, handlers };
};

describe("a grid laid out by a saved view", () => {
  it("orders, pins, sizes, hides and sorts by the view, utility columns first", () => {
    const state = getViewState(VIEW, IDS);
    assert.deepEqual(state.columnOrder, ["select", "open", "name", "domain", "arr"]);
    assert.deepEqual(state.columnPinning, { end: ["arr"], start: ["select", "open", "name"] });
    assert.deepEqual(state.columnVisibility, { domain: false });
    assert.deepEqual(state.columnSizing, { name: 240 });
    assert.deepEqual(state.sorting, [{ desc: true, id: "arr" }]);
    assert.equal(state.rowHeight, "medium");
  });

  it("writes a column change back as the view's columns, clamped to what it keeps", () => {
    const { changed, handlers } = handlersOn(VIEW);
    handlers.onColumnSizingChange((sizing) => ({ ...sizing, domain: 5000 }));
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
    const { changed, handlers } = handlersOn({
      ...VIEW,
      columns: [{ field: "gone", hidden: false }],
    });

    handlers.onColumnVisibilityChange({ arr: false });
    assert.deepEqual(changed().columns, [
      { field: "name", hidden: false },
      { field: "domain", hidden: false },
      { field: "arr", hidden: true },
    ]);
  });

  it("changes only the sorts on a sort, and only the row height on a density change", () => {
    const sorted = handlersOn(VIEW);
    sorted.handlers.onSortingChange([{ desc: false, id: "name" }]);
    assert.deepEqual(sorted.changed(), { ...VIEW, sorts: [{ field: "name", direction: "asc" }] });

    const denser = handlersOn(VIEW);
    denser.handlers.onRowHeightChange("tall");
    assert.deepEqual(denser.changed(), { ...VIEW, rowHeight: "tall" });
  });
});
