import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";
import { renderToString } from "react-dom/server";
import {
  InfiniteQueryObserver,
  MutationCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import type { MutationOptions } from "@tanstack/react-query";

import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { RecordPage } from "@repo/contract/record/record-schema";
import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost } from "@repo/plugin-sdk/testing";

import type { BoardColumn } from "./columns";
import type { ColumnPages, WrittenValues } from "./move";
import { compareRows } from "./move";
import type { LoadedColumn } from "./use-move-card";
import { useMoveCard } from "./use-move-card";

const cardIn = (id: string, stage: string, extra: RecordRow["values"] = {}): RecordRow => ({
  id,
  values: { name: id, stage, ...extra },
});

const columnFor = (value: string): BoardColumn => ({ color: null, label: value, value });

interface Save {
  fail: () => void;
  input: { recordId: string; values: WrittenValues };
  saved: () => void;
}

const ticks = async (left = 8): Promise<void> => {
  await settled();
  return left > 0 ? ticks(left - 1) : undefined;
};

/**
 * The host's mutation cache as far as a board relies on it (`createMutationCache` in
 * apps/web/src/orpc/query-client.ts): once the last of overlapping writes answered, a failure among
 * them reads every column again.
 */
const hostMutationCache = () => {
  const answered = new WeakSet<object>();
  let failedMeanwhile = false;
  return new MutationCache({
    onSettled: async (_answer, failure, _input, _move, mutation, { client }) => {
      answered.add(mutation);
      failedMeanwhile ||= failure !== null;
      const overlapping = client.isMutating({ predicate: (other) => !answered.has(other) });
      if (overlapping > 0 || !failedMeanwhile) {
        return;
      }
      failedMeanwhile = false;
      await client.invalidateQueries({ queryKey: ["records"] });
    },
  });
};

// The real `useMoveCard`, captured through a render, on a query client with the host's mutation
// cache and a fake server.
const openBoard = async (
  stored: Record<string, string[]>,
  {
    compare = null,
    more = [],
    unread = [],
  }: {
    compare?: ((a: RecordRow, b: RecordRow) => number) | null;
    /** Columns the server has more cards of than their first page. */
    more?: string[];
    /** Columns whose first read is still running when the board opens. */
    unread?: string[];
  } = {},
) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
    mutationCache: hostMutationCache(),
  });
  const state = { down: false };
  const fetches = new Map<string, number>();
  const firstReads = new Map<string, () => void>();

  const pageOf = (value: string, ids: readonly string[]): RecordPage => ({
    nextCursor: more.includes(value) ? "next" : null,
    referenceLabels: {},
    rows: ids.map((id) => cardIn(id, value, { amount: Number(id.replaceAll(/\D/gu, "")) })),
    total: { count: ids.length + (more.includes(value) ? 25 : 0), exact: true },
  });

  const read = async (value: string): Promise<RecordPage> => {
    fetches.set(value, (fetches.get(value) ?? 0) + 1);
    if (state.down) {
      throw new Error("The source is down");
    }
    const page = pageOf(value, stored[value] ?? []);
    if (fetches.get(value) === 1 && unread.includes(value)) {
      const held = Promise.withResolvers<null>();
      firstReads.set(value, () => held.resolve(null));
      await held.promise;
    }
    return page;
  };

  const columns: LoadedColumn[] = Object.keys(stored).map((value) => ({
    column: columnFor(value),
    key: ["records", "list", value],
  }));
  const stops = columns.map(({ column, key }) =>
    new InfiniteQueryObserver(queryClient, {
      getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
      initialPageParam: undefined,
      queryFn: () => read(column.value ?? ""),
      queryKey: key,
    }).subscribe(() => null),
  );
  await ticks();

  const saves: Save[] = [];
  const save = (input: Save["input"]) => {
    const answer = Promise.withResolvers<{ record: RecordRow }>();
    saves.push({
      fail: () => answer.reject(new Error("503")),
      input,
      saved: () => {
        const stage = String(input.values.stage);
        for (const [value, ids] of Object.entries(stored)) {
          stored[value] =
            value === stage ? [...ids, input.recordId] : ids.filter((id) => id !== input.recordId);
        }
        answer.resolve({ record: cardIn(input.recordId, stage) });
      },
    });
    return answer.promise;
  };

  const orpc = new Proxy(fakeHost().orpc, {
    get: (_utils, namespace) =>
      namespace === "records"
        ? {
            update: {
              mutationOptions: (options: MutationOptions) => ({
                ...options,
                mutationFn: save,
                mutationKey: ["records", "update"],
              }),
            },
          }
        : undefined,
  });

  const moves: ReturnType<typeof useMoveCard>[] = [];
  const Probe = () => {
    moves.push(
      useMoveCard({
        columns,
        compare,
        groupBy: { id: "stage" },
        object: { id: "deals" },
        onMoved: () => null,
      }),
    );
    return null;
  };
  const show = () => {
    renderToString(
      <QueryClientProvider client={queryClient}>
        <PluginHostContext value={fakeHost({ orpc })}>
          <Probe />
        </PluginHostContext>
      </QueryClientProvider>,
    );
    const move = moves.at(-1);
    assert.ok(move);
    return async (recordId: string, to: string) => {
      void move(recordId, columnFor(to));
      await ticks();
    };
  };
  const started = (recordId: string, to: string) => {
    const move = moves.at(-1);
    assert.ok(move);
    return move(recordId, columnFor(to));
  };

  const keyOf = (value: string) => columns.find(({ column }) => column.value === value)?.key ?? [];
  const pagesOf = (value: string) => queryClient.getQueryData<ColumnPages>(keyOf(value));

  return {
    board: () =>
      Object.fromEntries(
        columns.map(({ column }) => [
          column.value,
          pagesOf(column.value ?? "")?.pages.flatMap((page) => page.rows.map((row) => row.id)) ??
            null,
        ]),
      ),
    close: () => {
      for (const stop of stops) {
        stop();
      }
      queryClient.clear();
    },
    fetches: (value: string) => fetches.get(value) ?? 0,
    finishFirstRead: async (value: string) => {
      firstReads.get(value)?.();
      await ticks();
    },
    isFetching: (value: string) => queryClient.isFetching({ queryKey: keyOf(value) }) > 0,
    move: show(),
    /** The board opened again, as going to another view and back does. */
    reopen: show,
    saves,
    settle: async (answer: () => void) => {
      answer();
      await ticks();
    },
    /** A move without waiting for it: its promise. */
    start: started,
    state,
    totals: () =>
      Object.fromEntries(
        columns.map(({ column }) => [
          column.value,
          pagesOf(column.value ?? "")?.pages[0]?.total?.count ?? null,
        ]),
      ),
  };
};

const answerOf = (board: { saves: Save[] }, recordId: string) => {
  const save = board.saves.find(({ input }) => input.recordId === recordId);
  assert.ok(save, `${recordId} was written`);
  return save;
};

describe("a failed move", () => {
  test("puts a lone card back at its place, with both totals", async () => {
    const board = await openBoard({ lead: ["c1", "c2", "c3"], won: [] });
    await board.move("c2", "won");
    assert.deepEqual(board.board(), { lead: ["c1", "c3"], won: ["c2"] });
    assert.deepEqual(board.totals(), { lead: 2, won: 1 });

    board.state.down = true;
    await board.settle(answerOf(board, "c2").fail);
    assert.deepEqual(board.board(), { lead: ["c1", "c2", "c3"], won: [] });
    assert.deepEqual(board.totals(), { lead: 3, won: 0 });
    board.close();
  });

  test("two cards leaving one column both fail: each goes back, once", async () => {
    const board = await openBoard({ lead: ["c1", "c2"], won: [] });
    await board.move("c1", "won");
    await board.move("c2", "won");
    board.state.down = true;
    await board.settle(answerOf(board, "c1").fail);
    await board.settle(answerOf(board, "c2").fail);
    assert.deepEqual(board.board().won, []);
    assert.deepEqual(board.board().lead?.toSorted(), ["c1", "c2"]);
    assert.deepEqual(board.totals(), { lead: 2, won: 0 });
    board.close();
  });

  test("leaves the other move's card alone, whichever answers first", async () => {
    const failsFirst = await openBoard({ lead: ["c1", "c2"], won: [] });
    await failsFirst.move("c1", "won");
    await failsFirst.move("c2", "won");
    failsFirst.state.down = true;
    await failsFirst.settle(answerOf(failsFirst, "c1").fail);
    await failsFirst.settle(answerOf(failsFirst, "c2").saved);
    assert.deepEqual(failsFirst.board(), { lead: ["c1"], won: ["c2"] });
    failsFirst.close();

    const savesFirst = await openBoard({ lead: ["c1", "c2"], won: [] });
    await savesFirst.move("c1", "won");
    await savesFirst.move("c2", "won");
    savesFirst.state.down = true;
    await savesFirst.settle(answerOf(savesFirst, "c2").saved);
    await savesFirst.settle(answerOf(savesFirst, "c1").fail);
    assert.deepEqual(savesFirst.board(), { lead: ["c1"], won: ["c2"] });
    assert.deepEqual(savesFirst.totals(), { lead: 1, won: 1 });
    savesFirst.close();
  });

  test("two moves through one column: no card shows twice", async () => {
    const bothFail = await openBoard({ lead: ["c1"], lost: [], won: ["c2"] });
    await bothFail.move("c1", "won");
    await bothFail.move("c2", "lost");
    bothFail.state.down = true;
    await bothFail.settle(answerOf(bothFail, "c1").fail);
    await bothFail.settle(answerOf(bothFail, "c2").fail);
    assert.deepEqual(bothFail.board(), { lead: ["c1"], lost: [], won: ["c2"] });
    bothFail.close();

    const oneSaved = await openBoard({ lead: ["c1"], lost: [], won: ["c2"] });
    await oneSaved.move("c1", "won");
    await oneSaved.move("c2", "lost");
    oneSaved.state.down = true;
    await oneSaved.settle(answerOf(oneSaved, "c2").saved);
    await oneSaved.settle(answerOf(oneSaved, "c1").fail);
    assert.deepEqual(oneSaved.board(), { lead: ["c1"], lost: ["c2"], won: [] });
    oneSaved.close();
  });

  test("a card a later move took on stays where that move put it", async () => {
    const board = await openBoard({ lead: ["c1"], lost: [], won: [] });
    await board.move("c1", "won");
    await board.move("c1", "lost");
    const [first, second] = board.saves;
    assert.ok(first && second);
    board.state.down = true;
    await board.settle(second.saved);
    await board.settle(first.fail);
    assert.deepEqual(board.board(), { lead: [], lost: ["c1"], won: [] });
    board.close();
  });

  test("takes back the count of a card that landed past the loaded ones", async () => {
    const board = await openBoard(
      { lead: ["c90"], won: ["c1", "c2"] },
      { compare: compareRows([{ attributeId: "amount", direction: "asc" }]), more: ["won"] },
    );
    await board.move("c90", "won");
    assert.deepEqual(board.board(), { lead: [], won: ["c1", "c2"] });
    assert.deepEqual(board.totals(), { lead: 0, won: 28 });
    board.state.down = true;
    await board.settle(answerOf(board, "c90").fail);
    assert.deepEqual(board.board(), { lead: ["c90"], won: ["c1", "c2"] });
    assert.deepEqual(board.totals(), { lead: 1, won: 27 });
    board.close();
  });

  test("every column is read again once, after the last move answered", async () => {
    const board = await openBoard({ lead: ["c1", "c2"], lost: ["c3"], won: [] });
    await board.move("c1", "won");
    await board.move("c2", "won");
    await board.settle(answerOf(board, "c1").fail);
    assert.equal(board.fetches("lead"), 1, "a read now would drop the move still in flight");
    assert.deepEqual(board.board(), { lead: ["c1"], lost: ["c3"], won: ["c2"] });

    await board.settle(answerOf(board, "c2").saved);
    assert.deepEqual(
      ["lead", "lost", "won"].map((value) => board.fetches(value)),
      [2, 2, 2],
      "the host's read alone: the board reads none of them again",
    );
    assert.deepEqual(board.board(), { lead: ["c1"], lost: ["c3"], won: ["c2"] });
    board.close();
  });
});

describe("a move outliving its board", () => {
  test("the board opened after it holds its read until the move settles", async () => {
    const board = await openBoard({ lead: ["c1", "c2"], won: [] });
    await board.move("c1", "won");
    const moveReopened = board.reopen();
    await moveReopened("c2", "won");
    await board.settle(answerOf(board, "c2").fail);
    assert.equal(board.fetches("lead"), 1, "a read now would drop the first move");
    assert.deepEqual(board.board(), { lead: ["c2"], won: ["c1"] });

    await board.settle(answerOf(board, "c1").saved);
    assert.equal(board.fetches("lead"), 2);
    assert.deepEqual(board.board(), { lead: ["c2"], won: ["c1"] });
    board.close();
  });

  test("what it leaves to read is read once the board opened after it settles", async () => {
    const board = await openBoard({ lead: ["c1", "c2"], won: [] });
    await board.move("c1", "won");
    const moveReopened = board.reopen();
    await moveReopened("c2", "won");
    await board.settle(answerOf(board, "c1").fail);
    assert.equal(board.fetches("lead"), 1, "a read now would drop the second move");

    await board.settle(answerOf(board, "c2").saved);
    assert.equal(board.fetches("lead"), 2);
    assert.deepEqual(board.board(), { lead: ["c1"], won: ["c2"] });
    board.close();
  });
});

describe("a move that saves", () => {
  test("reads no column again: it wrote the two it changed", async () => {
    const board = await openBoard({ lead: ["c1"], won: [] });
    await board.move("c1", "won");
    await board.settle(answerOf(board, "c1").saved);
    assert.deepEqual(board.board(), { lead: [], won: ["c1"] });
    assert.equal(board.fetches("lead"), 1);
    assert.equal(board.fetches("won"), 1);
    board.close();
  });
});

describe("a move onto a column still loading", () => {
  test("leaves its first load running, then reads it again: that load predates the write", async () => {
    const board = await openBoard({ lead: ["c1"], won: [] }, { unread: ["won"] });
    assert.equal(board.isFetching("won"), true);
    await board.move("c1", "won");
    assert.equal(board.isFetching("won"), true, "nothing would start it again");

    await board.finishFirstRead("won");
    assert.deepEqual(board.board(), { lead: [], won: [] });

    await board.settle(answerOf(board, "c1").saved);
    assert.deepEqual(board.board(), { lead: [], won: ["c1"] });
    assert.equal(board.fetches("won"), 2);
    board.close();
  });

  test("drops a first load the move outlasted: it would answer from before the write", async () => {
    const board = await openBoard({ lead: ["c1"], won: [] }, { unread: ["won"] });
    await board.move("c1", "won");
    await board.settle(answerOf(board, "c1").saved);
    assert.deepEqual(board.board(), { lead: [], won: ["c1"] });
    assert.equal(board.fetches("won"), 2);
    board.close();
  });

  test("still loads it when the move fails: its first load stands", async () => {
    const board = await openBoard({ lead: ["c1"], won: [] }, { unread: ["won"] });
    await board.move("c1", "won");
    await board.settle(answerOf(board, "c1").fail);
    await board.finishFirstRead("won");
    assert.deepEqual(board.board(), { lead: ["c1"], won: [] });
    assert.equal(board.fetches("won"), 1, "the move wrote nothing that load predates");
    board.close();
  });
});

/** Undefined once the promise settled, `pending` while it hasn't. */
const peek = (promise: Promise<void>) => Promise.race([promise, settled("pending")]);

describe("a move's promise", () => {
  test("settles once the save answers, saved or failed, and never rejects", async () => {
    const board = await openBoard({ lead: ["c1", "c2"], won: [] });
    const saving = board.start("c1", "won");
    await ticks();
    assert.equal(await peek(saving), "pending", "it waits for the server");
    await board.settle(answerOf(board, "c1").saved);
    assert.equal(await peek(saving), undefined);

    const failing = board.start("c2", "won");
    await ticks();
    assert.equal(await peek(failing), "pending");
    board.state.down = true;
    await board.settle(answerOf(board, "c2").fail);
    assert.equal(await peek(failing), undefined, "a failed save resolves too");
    board.close();
  });
});
