import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ColumnPages } from "./move";
import type { ColumnQuery } from "./use-board-column";
import { columnPhaseOf } from "./use-board-column";

const pages = (count: number): ColumnPages => ({
  pageParams: [undefined],
  pages: [{ nextCursor: null, referenceLabels: {}, rows: [], total: { count, kind: "exact" } }],
});

/** A column's query as TanStack hands it over, counting what the phase asks of it. */
const queryOf = (state: Partial<Pick<ColumnQuery, "data" | "error" | "hasNextPage">> = {}) => {
  const asked = { nextPages: 0, refetches: 0 };
  const query: ColumnQuery = {
    data: undefined,
    error: null,
    fetchNextPage: () => {
      asked.nextPages += 1;
    },
    hasNextPage: false,
    isFetchingNextPage: false,
    refetch: () => {
      asked.refetches += 1;
    },
    ...state,
  };
  return { asked, query };
};

const forbidden = Object.assign(new Error("No access"), {
  code: "FORBIDDEN",
  defined: true,
});

describe("a column's phase", () => {
  test("is idle while the column isn't near: its query is off, so it would never load", () => {
    assert.deepEqual(columnPhaseOf(queryOf().query, false), { kind: "idle" });
    assert.deepEqual(columnPhaseOf(queryOf().query, true), { kind: "loading" });
  });

  test("once read is loaded, with the first page's total, near or not", () => {
    for (const near of [true, false]) {
      const phase = columnPhaseOf(queryOf({ data: pages(3) }).query, near);
      assert.deepEqual(phase, { kind: "loaded", more: null, total: { count: 3, kind: "exact" } });
    }
  });

  test("offers Load more only while pages are left, and it reads the next one", () => {
    const { asked, query } = queryOf({ data: pages(30), hasNextPage: true });
    const phase = columnPhaseOf(query, true);
    assert.ok(phase.kind === "loaded" && phase.more, "Load more is offered");
    phase.more.load();
    assert.equal(asked.nextPages, 1);
  });

  test("that failed first offers Try again, which reads the column again", () => {
    const { asked, query } = queryOf({ error: new Error("503") });
    const phase = columnPhaseOf(query, true);
    assert.ok(phase.kind === "failed", `expected failed, got ${phase.kind}`);
    phase.retry();
    assert.equal(asked.refetches, 1);
  });

  test("out of reach says why, with nothing to retry", () => {
    const phase = columnPhaseOf(queryOf({ error: forbidden }).query, true);
    assert.deepEqual(phase, {
      failure: { kind: "forbidden", message: "No access" },
      kind: "unavailable",
    });
  });

  test("keeps its cards through a failed refresh", () => {
    const phase = columnPhaseOf(queryOf({ data: pages(2), error: new Error("503") }).query, true);
    assert.equal(phase.kind, "loaded");
  });
});
