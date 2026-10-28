import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getCellRange, getHasCellRangeSelection, getIsSameCell } from "./data-grid-layout";

const A1 = { columnId: "a", rowId: "1" };
const B2 = { columnId: "b", rowId: "2" };

describe("cell positions", () => {
  it("compares cells by row and column id", () => {
    assert.equal(getIsSameCell(A1, { columnId: "a", rowId: "1" }), true);
    assert.equal(getIsSameCell(A1, { columnId: "a", rowId: "2" }), false);
    assert.equal(getIsSameCell(A1, { columnId: "b", rowId: "1" }), false);
    assert.equal(getIsSameCell(null, A1), false);
    assert.equal(getIsSameCell(A1, null), false);
  });

  it("builds single-cell and two-corner ranges", () => {
    assert.deepEqual(getCellRange(A1), {
      anchorColumnId: "a",
      anchorRowId: "1",
      focusColumnId: "a",
      focusRowId: "1",
    });
    assert.deepEqual(getCellRange(A1, B2), {
      anchorColumnId: "a",
      anchorRowId: "1",
      focusColumnId: "b",
      focusRowId: "2",
    });
    assert.equal(getHasCellRangeSelection([getCellRange(A1)]), false);
    assert.equal(getHasCellRangeSelection([getCellRange(A1, B2)]), true);
  });
});
