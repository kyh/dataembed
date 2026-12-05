import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PagedRead, QueryRead } from "@repo/plugin-sdk/read-state";

import type { ColumnPages } from "./move.ts";
import { columnPhaseOf } from "./use-board-column.ts";

type ColumnQuery = QueryRead<ColumnPages> & PagedRead;

const pages = (count: number) =>
  ({
    pageParams: [undefined],
    pages: [
      { nextCursor: null, referenceLabels: {}, records: [], total: { count, kind: "exact" } },
    ],
  }) satisfies ColumnPages;

const queryOf = (
  state: Partial<Pick<ColumnQuery, "data" | "error" | "hasNextPage" | "isFetchNextPageError">> = {},
) => {
  const asked = { nextPages: 0, refetches: 0 };

  const query: ColumnQuery = {
    data: undefined,
    error: null,
    fetchNextPage: () => {
      asked.nextPages += 1;
    },
    hasNextPage: false,
    isFetchNextPageError: false,
    isFetching: false,
    isFetchingNextPage: false,
    refetch: () => {
      asked.refetches += 1;
    },
    ...state,
  };

  return { asked, query };
};

describe("a column's phase", () => {
  test("once read is loaded, with the first page's total", () => {
    const phase = columnPhaseOf(queryOf({ data: pages(3) }).query);

    assert.deepEqual(phase, {
      kind: "loaded",
      more: { kind: "none" },
      total: { count: 3, kind: "exact" },
    });
  });

  test("offers Load more only while pages are left, and it reads the next one", () => {
    const { asked, query } = queryOf({ data: pages(30), hasNextPage: true });
    const phase = columnPhaseOf(query);
    assert.ok(phase.kind === "loaded" && phase.more.kind === "available", "Load more is offered");
    phase.more.load();
    assert.equal(asked.nextPages, 1);
  });

  test("keeps its cards when the next page fails, and says why", () => {
    const { query } = queryOf({
      data: pages(30),
      error: new Error("503"),
      hasNextPage: true,
      isFetchNextPageError: true,
    });

    const phase = columnPhaseOf(query);
    assert.ok(phase.kind === "loaded", `expected loaded, got ${phase.kind}`);
    assert.equal(phase.more.kind, "failed");
  });

  test("that failed first offers Try again, which reads the column again", () => {
    const { asked, query } = queryOf({ error: new Error("503") });
    const phase = columnPhaseOf(query);
    assert.ok(phase.kind === "failed", `expected failed, got ${phase.kind}`);
    phase.retry();
    assert.equal(asked.refetches, 1);
  });

  test("keeps its cards through a failed refresh", () => {
    const phase = columnPhaseOf(queryOf({ data: pages(2), error: new Error("503") }).query);
    assert.equal(phase.kind, "loaded");
  });
});
