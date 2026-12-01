import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ALL_ROWS_LOADED, END_REACHED_THRESHOLD, endReached } from "./data-grid-rows-status.ts";
import type { GridRowsStatus, MoreRows } from "./data-grid-rows-status.ts";

const ROWS = Array.from({ length: 40 }, (_, index) => index);
const LAST = ROWS.length - 1;
const NEAR_END = LAST - END_REACHED_THRESHOLD;
const load = () => {};
const ready = (more: MoreRows) => ({ kind: "ready", more, total: null }) satisfies GridRowsStatus;
const AVAILABLE = ready({ kind: "available", load });

describe("the end-of-rows latch", () => {
  it("asks for the next page once near the end, then not again for the same rows", () => {
    const first = endReached(AVAILABLE, null, { lastRenderedIndex: NEAR_END, rows: ROWS });
    assert.equal(first.load, load);
    assert.equal(first.latch, ROWS);

    const again = endReached(AVAILABLE, first.latch, { lastRenderedIndex: LAST, rows: ROWS });
    assert.deepEqual(again, { latch: ROWS, load: null });
  });

  it("waits while the viewport is far from the end", () => {
    assert.deepEqual(endReached(AVAILABLE, null, { lastRenderedIndex: NEAR_END - 1, rows: ROWS }), {
      latch: null,
      load: null,
    });
  });

  it("asks at once with no rows loaded", () => {
    assert.equal(endReached(AVAILABLE, null, { lastRenderedIndex: -1, rows: [] }).load, load);
  });

  it("re-arms while a page loads, so the same rows ask again once it is cancelled", () => {
    const loading = endReached(ready({ kind: "loading" }), ROWS, {
      lastRenderedIndex: LAST,
      rows: ROWS,
    });

    assert.deepEqual(loading, { latch: null, load: null });
    assert.equal(
      endReached(AVAILABLE, loading.latch, { lastRenderedIndex: LAST, rows: ROWS }).load,
      load,
    );
  });

  it("re-arms on a failed page but never retries it", () => {
    const failed = ready({
      kind: "failed",
      read: { failure: { kind: "transient", message: "offline" }, kind: "failed", retry: load },
    });

    assert.deepEqual(endReached(failed, ROWS, { lastRenderedIndex: LAST, rows: ROWS }), {
      latch: null,
      load: null,
    });
  });

  it("never asks when every row is loaded, or while the rows aren't the query's", () => {
    const statuses: GridRowsStatus[] = [
      ALL_ROWS_LOADED,
      { kind: "replacing", total: null },
      { kind: "loading" },
      {
        kind: "failed",
        read: { failure: { kind: "missing", message: "gone" }, kind: "unavailable" },
      },
    ];

    for (const status of statuses) {
      assert.deepEqual(endReached(status, null, { lastRenderedIndex: LAST, rows: ROWS }), {
        latch: null,
        load: null,
      });
    }
  });
});
