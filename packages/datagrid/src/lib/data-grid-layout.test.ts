import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  getCellRange,
  getHasCellRangeSelection,
  getIsSameCell,
  getRowApartIndex,
  getRowWindowIndexes,
} from "./data-grid-layout";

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

const rows = (indexes: number[]) => indexes.map((index) => ({ index }));

describe("row window", () => {
  it("renders the contiguous window when no row is pinned, from the top too", () => {
    assert.deepEqual(getRowWindowIndexes({ pinned: -1, start: 0, total: 3 }), [0, 1, 2]);
    assert.deepEqual(getRowWindowIndexes({ pinned: -1, start: 5, total: 3 }), [5, 6, 7]);
    assert.deepEqual(getRowWindowIndexes({ pinned: 6, start: 5, total: 3 }), [5, 6, 7]);
  });

  it("moves the window over a row to take in a pinned row next to it", () => {
    assert.deepEqual(getRowWindowIndexes({ pinned: 4, start: 5, total: 3 }), [4, 5, 6]);
    assert.deepEqual(getRowWindowIndexes({ pinned: 8, start: 5, total: 3 }), [6, 7, 8]);
  });

  it("renders a pinned row further away apart from the window", () => {
    assert.deepEqual(getRowWindowIndexes({ pinned: 1, start: 5, total: 3 }), [1, 5, 6, 7]);
    assert.deepEqual(getRowWindowIndexes({ pinned: 20, start: 5, total: 3 }), [5, 6, 7, 20]);
  });

  it("finds the row rendered apart, past a gap at either end", () => {
    assert.equal(getRowApartIndex(rows([5, 6, 7])), -1);
    assert.equal(getRowApartIndex(rows([5])), -1);
    assert.equal(getRowApartIndex(rows([])), -1);
    assert.equal(getRowApartIndex(rows([1, 5, 6, 7])), 1);
    assert.equal(getRowApartIndex(rows([5, 6, 7, 20])), 20);
  });
});
