import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";
import { ORPCError } from "@orpc/client";
import { InfiniteQueryObserver, keepPreviousData, QueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";

import type { RecordPage } from "@repo/contract/record/record-schema";
import type { GridRowsStatus } from "@repo/datagrid/lib/data-grid-rows-status";

import { rowsStatusOf } from "./rows-status";

type Cursor = string | undefined;

interface Ask {
  cursor: Cursor;
  fail: (error: Error) => void;
  /** Answers a page, with another after it when `next` is set. */
  page: (next?: string) => void;
}

const ticks = async (left = 6): Promise<void> => {
  await settled();
  return left > 0 ? ticks(left - 1) : undefined;
};

/** A paged list behind a real observer, as `useInfiniteQuery` drives it; the test answers each ask. */
const createList = () => {
  const asks: Ask[] = [];
  const queryFn = ({ pageParam }: { pageParam: Cursor }) => {
    const answer = Promise.withResolvers<RecordPage>();
    asks.push({
      cursor: pageParam,
      fail: answer.reject,
      page: (next) =>
        answer.resolve({
          nextCursor: next ?? null,
          referenceLabels: {},
          rows: [{ id: pageParam ?? "first", values: {} }],
          total: pageParam === undefined ? { count: 3, kind: "exact" } : null,
        }),
    });
    return answer.promise;
  };
  const optionsFor = (search: string) => ({
    getNextPageParam: (last: RecordPage): Cursor => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    placeholderData: keepPreviousData,
    queryFn,
    queryKey: ["records", search],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const observer = new InfiniteQueryObserver<
    RecordPage,
    Error,
    InfiniteData<RecordPage, Cursor>,
    string[],
    Cursor
  >(client, optionsFor(""));
  const unsubscribe = observer.subscribe(() => {});

  const status = (): GridRowsStatus => {
    const result = observer.getCurrentResult();
    return rowsStatusOf(result, result.data?.pages[0]?.total ?? null);
  };
  const answer = async (respond: (ask: Ask) => void) => {
    await ticks();
    const ask = asks.shift();
    assert.ok(ask, "the list asked for a page");
    respond(ask);
    await ticks();
    return ask;
  };
  const search = (text: string) => observer.setOptions(optionsFor(text));
  /** What a write's declared `invalidates` does: the loaded pages are read again. */
  const invalidate = () => {
    void client.invalidateQueries({ queryKey: ["records"] });
  };

  return { answer, asks, invalidate, search, status, unsubscribe };
};

const kindsOf = (status: GridRowsStatus) =>
  status.kind === "ready" ? `ready, more ${status.more.kind}` : status.kind;

/** The status's own retry or load: what the grid's Try again or the end of the rows calls. */
const actOn = (status: GridRowsStatus) => {
  if (status.kind === "failed" && status.read.kind === "failed") {
    status.read.retry();
    return;
  }
  if (status.kind === "ready") {
    if (status.more.kind === "available") {
      status.more.load();
      return;
    }
    if (status.more.kind === "failed" && status.more.read.kind === "failed") {
      status.more.read.retry();
      return;
    }
  }
  assert.fail(`nothing to call while ${kindsOf(status)}`);
};

describe("a paged list as the grid's status", () => {
  test("loads, pages to the end and stops", async () => {
    const list = createList();
    assert.equal(list.status().kind, "loading");

    await list.answer((ask) => ask.page("2"));
    const first = list.status();
    assert.equal(kindsOf(first), "ready, more available");
    assert.deepEqual(first.kind === "ready" ? first.total : null, { count: 3, kind: "exact" });

    actOn(first);
    await ticks();
    assert.equal(kindsOf(list.status()), "ready, more loading");

    const second = await list.answer((ask) => ask.page());
    assert.equal(second.cursor, "2");
    assert.equal(kindsOf(list.status()), "ready, more none");
    list.unsubscribe();
  });

  test("a first page that fails offers a retry that loads again", async () => {
    const list = createList();
    await list.answer((ask) => ask.fail(new ORPCError("SERVICE_UNAVAILABLE")));
    const failed = list.status();
    assert.equal(failed.kind, "failed");
    assert.equal(failed.kind === "failed" ? failed.read.kind : null, "failed");

    actOn(failed);
    await ticks();
    assert.equal(list.status().kind, "loading");
    await list.answer((ask) => ask.page());
    assert.equal(kindsOf(list.status()), "ready, more none");
    list.unsubscribe();
  });

  test("a first page that can't load offers no retry", async () => {
    const list = createList();
    await list.answer((ask) =>
      ask.fail(new ORPCError("NOT_FOUND", { message: "This object is gone" })),
    );
    assert.deepEqual(list.status(), {
      kind: "failed",
      read: { failure: { kind: "missing", message: "This object is gone" }, kind: "unavailable" },
    });
    list.unsubscribe();
  });

  test("a next page that fails is retried only by its Try again", async () => {
    const list = createList();
    await list.answer((ask) => ask.page("2"));
    actOn(list.status());
    await list.answer((ask) => ask.fail(new ORPCError("SERVICE_UNAVAILABLE")));
    const failed = list.status();
    assert.equal(kindsOf(failed), "ready, more failed");
    assert.equal(list.asks.length, 0);

    actOn(failed);
    await ticks();
    assert.equal(kindsOf(list.status()), "ready, more loading", "not failed while it retries");
    const retried = await list.answer((ask) => ask.page());
    assert.equal(retried.cursor, "2");
    assert.equal(kindsOf(list.status()), "ready, more none");
    list.unsubscribe();
  });

  test("a next page whose cursor went stale is retried by reading the list again", async () => {
    const list = createList();
    await list.answer((ask) => ask.page("2"));
    actOn(list.status());
    await list.answer((ask) =>
      ask.fail(new ORPCError("CONFLICT", { message: "The list changed" })),
    );

    actOn(list.status());
    const reread = await list.answer((ask) => ask.page());
    assert.equal(reread.cursor, undefined);
    list.unsubscribe();
  });

  test("a refresh of the loaded pages isn't cancelled by asking for the next one", async () => {
    const list = createList();
    await list.answer((ask) => ask.page("2"));
    list.invalidate();
    await ticks();
    assert.equal(kindsOf(list.status()), "ready, more loading");

    const refreshed = await list.answer((ask) => ask.page("2"));
    assert.equal(refreshed.cursor, undefined);
    assert.equal(kindsOf(list.status()), "ready, more available");
    list.unsubscribe();
  });

  test("a refresh that fails keeps the rows, and the next page", async () => {
    const list = createList();
    await list.answer((ask) => ask.page("2"));
    list.invalidate();
    await list.answer((ask) => ask.fail(new ORPCError("SERVICE_UNAVAILABLE")));
    assert.equal(kindsOf(list.status()), "ready, more available");
    list.unsubscribe();
  });

  test("a changed query shows the previous rows as replaced until it answers", async () => {
    const list = createList();
    await list.answer((ask) => ask.page("2"));
    list.search("acme");
    assert.deepEqual(list.status(), { kind: "replacing", total: { count: 3, kind: "exact" } });

    await list.answer((ask) => ask.page());
    assert.equal(kindsOf(list.status()), "ready, more none");
    list.unsubscribe();
  });
});
