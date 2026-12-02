import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { RecordTotal } from "@repo/contract/record/record-schema";

import { isCountable, rowCountText } from "./data-grid-row-count.ts";
import { ALL_ROWS_LOADED } from "./data-grid-rows-status.ts";
import type { GridRowsStatus, MoreRows } from "./data-grid-rows-status.ts";

const NOUN = { one: "deal", other: "deals" };

const NO_MORE: MoreRows = { kind: "none" };

const ready = (total: RecordTotal | null, more: MoreRows = NO_MORE) =>
  ({ kind: "ready", more, total }) satisfies GridRowsStatus;

const MORE: MoreRows = { kind: "available", load: () => {} };

describe("the row count", () => {
  it("says nothing until the rows load", () => {
    assert.equal(rowCountText({ kind: "loading" }, 0, NOUN), null);
    assert.equal(
      rowCountText(
        {
          kind: "failed",
          read: { failure: { kind: "missing", message: "Gone" }, kind: "unavailable" },
        },
        0,
        NOUN,
      ),
      null,
    );
  });

  it("calls a loaded list with no rows empty", () => {
    assert.equal(rowCountText(ALL_ROWS_LOADED, 0, NOUN), "0 deals");
    assert.equal(rowCountText(ready({ count: 0, kind: "exact" }), 0, NOUN), "0 deals");
  });

  it("counts the rows in hand when there is no total", () => {
    assert.equal(rowCountText(ALL_ROWS_LOADED, 1, NOUN), "1 deal");
  });

  it("marks a count without a total as partial while pages remain", () => {
    assert.equal(rowCountText(ready(null, MORE), 2, NOUN), "2+ deals");
    assert.equal(rowCountText(ready(null, { kind: "loading" }), 2, NOUN), "2+ deals");
  });

  it("sets the loaded rows against the total", () => {
    assert.equal(rowCountText(ready({ count: 1200, kind: "exact" }), 2, NOUN), "2 of 1,200 deals");
    assert.equal(
      rowCountText(ready({ count: 10_000, kind: "at_least" }), 2, NOUN),
      "2 of 10,000+ deals",
    );
    assert.equal(
      rowCountText(ready({ count: 1200, kind: "estimate" }), 2, NOUN),
      "2 of ~1,200 deals",
    );
  });

  it("leaves the noun out where the page already names the rows", () => {
    assert.equal(rowCountText(ready({ count: 1200, kind: "exact" }), 2, null), "2 of 1,200");
    assert.equal(rowCountText(ready(null, MORE), 2, null), "2+");
  });

  it("keeps the previous query's count while a changed one loads", () => {
    assert.equal(
      rowCountText({ kind: "replacing", total: { count: 2, kind: "exact" } }, 2, NOUN),
      "2 deals",
    );
  });

  it("offers an exact count for an estimate or a floor, never for an exact total", () => {
    assert.equal(isCountable(ready({ count: 1200, kind: "estimate" })), true);
    assert.equal(isCountable(ready({ count: 10_000, kind: "at_least" })), true);
    assert.equal(isCountable(ready({ count: 2, kind: "exact" })), false);
    assert.equal(isCountable(ready(null)), false);
    assert.equal(isCountable({ kind: "loading" }), false);
  });
});
