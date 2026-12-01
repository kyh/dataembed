import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";
import { noop } from "@tanstack/react-query";

import type { PagedRead, QueryRead, ReadState } from "./read-state.ts";
import { joinReads, nextPageOf, readFailureOf, readStateOf, unreadable } from "./read-state.ts";

const ROWS = ["Acme"];

const read = (answer: Partial<QueryRead<string[]>> = {}) => ({
  data: answer.data,
  error: answer.error ?? null,
  refetch: answer.refetch ?? noop,
});

const transient = () => new ORPCError("SERVICE_UNAVAILABLE", { message: "Down for a moment" });

const both = (a: string, b: number) =>
  ({ data: `${a} ${b}`, kind: "ready" }) satisfies ReadState<string>;

const failed = (message: string, retry: () => void) =>
  ({
    failure: { kind: "transient", message },
    kind: "failed",
    retry,
  }) satisfies ReadState<never>;

describe("readStateOf", () => {
  test("loading until an answer, then ready", () => {
    assert.deepEqual(readStateOf(read()), { kind: "loading" });
    assert.deepEqual(readStateOf(read({ data: ROWS })), { data: ROWS, kind: "ready" });
  });

  test("a failure that may answer differently offers a retry that reads again", () => {
    let refetches = 0;

    const state = readStateOf(
      read({
        error: transient(),
        refetch: () => {
          refetches += 1;
        },
      }),
    );

    assert.ok(state.kind === "failed");
    assert.deepEqual(state.failure, { kind: "transient", message: "Down for a moment" });
    state.retry();
    assert.equal(refetches, 1);
  });

  test("a failed refresh keeps what was read", () => {
    for (const error of [
      transient(),
      new ORPCError("CONFLICT", { message: "Changed" }),
      new ORPCError("PRECONDITION_FAILED", { message: "Source down" }),
    ]) {
      assert.deepEqual(readStateOf(read({ data: ROWS, error })), { data: ROWS, kind: "ready" });
    }
  });

  test("an answer that it's gone or out of reach replaces what was read", () => {
    assert.deepEqual(
      readStateOf(read({ data: ROWS, error: new ORPCError("NOT_FOUND", { message: "Gone" }) })),
      { failure: { kind: "missing", message: "Gone" }, kind: "unavailable" },
    );
    assert.deepEqual(
      readStateOf(read({ data: ROWS, error: new ORPCError("FORBIDDEN", { message: "Admins" }) })),
      { failure: { kind: "forbidden", message: "Admins" }, kind: "unavailable" },
    );
  });
});

test("readFailureOf retries only what may answer differently", () => {
  assert.deepEqual(readFailureOf({ kind: "blocked", message: "Wait" }, noop), {
    failure: { kind: "blocked", message: "Wait" },
    kind: "unavailable",
  });
  assert.deepEqual(readFailureOf({ kind: "stale", message: "Changed" }, noop), {
    failure: { kind: "stale", message: "Changed" },
    kind: "failed",
    retry: noop,
  });
});

test("unreadable is final, in its own words", () => {
  assert.deepEqual(unreadable("x"), {
    failure: { kind: "invalid", message: "x" },
    kind: "unavailable",
  });
});

const paged = (answer: Partial<PagedRead> = {}) =>
  ({
    error: null,
    fetchNextPage: noop,
    hasNextPage: true,
    isFetchNextPageError: false,
    isFetching: false,
    isFetchingNextPage: false,
    refetch: noop,
    ...answer,
  }) satisfies PagedRead;

describe("nextPageOf", () => {
  test("offers the next page while one remains, then none", () => {
    let fetched = 0;

    const more = nextPageOf(
      paged({
        fetchNextPage: () => {
          fetched += 1;
        },
      }),
    );

    assert.ok(more.kind === "available");
    more.load();
    assert.equal(fetched, 1);
    assert.equal(nextPageOf(paged({ hasNextPage: false })).kind, "none");
  });

  test("waits while a refresh of the loaded pages runs, which a page asked for would cancel", () => {
    assert.equal(nextPageOf(paged({ isFetching: true })).kind, "loading");
    assert.equal(nextPageOf(paged({ isFetching: true, isFetchingNextPage: true })).kind, "loading");
  });

  test("a failed next page shows its failure, and its retry asks for that page again", () => {
    let fetched = 0;

    const more = nextPageOf(
      paged({
        error: transient(),
        fetchNextPage: () => {
          fetched += 1;
        },
        isFetchNextPageError: true,
      }),
    );

    assert.ok(more.kind === "failed" && more.read.kind === "failed");
    assert.equal(more.read.failure.message, "Down for a moment");
    more.read.retry();
    assert.equal(fetched, 1);
  });

  test("a stale cursor reads the list again rather than the same page", () => {
    let refetched = 0;

    const more = nextPageOf(
      paged({
        error: new ORPCError("CONFLICT", { message: "Changed" }),
        isFetchNextPageError: true,
        refetch: () => {
          refetched += 1;
        },
      }),
    );

    assert.ok(more.kind === "failed" && more.read.kind === "failed");
    more.read.retry();
    assert.equal(refetched, 1);
  });
});

describe("joinReads", () => {
  test("lays out two ready reads", () => {
    assert.deepEqual(joinReads({ data: "a", kind: "ready" }, { data: 1, kind: "ready" }, both), {
      data: "a 1",
      kind: "ready",
    });
  });

  test("unavailable wins over a failure, a failure over loading", () => {
    const missing = unreadable("No object");
    assert.deepEqual(joinReads(failed("Down", noop), missing, both), missing);
    assert.equal(joinReads({ kind: "loading" }, failed("Down", noop), both).kind, "failed");
    assert.deepEqual(joinReads({ data: "a", kind: "ready" }, { kind: "loading" }, both), {
      kind: "loading",
    });
  });

  test("its retry reads each failed read again", () => {
    const retried: string[] = [];

    const joined = joinReads(
      failed("First", () => {
        retried.push("a");
      }),
      failed("Second", () => {
        retried.push("b");
      }),
      both,
    );

    assert.ok(joined.kind === "failed");
    assert.equal(joined.failure.message, "First");
    joined.retry();
    assert.deepEqual(retried, ["a", "b"]);
  });
});
