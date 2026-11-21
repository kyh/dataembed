import "@/test/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";

import { orpc } from "./client";
import { createQueryClient, TABLE_SYNC_POLL_MS } from "./query-client";

const workspace = "acme-abc123";

const shown = <TAnswer>(
  queryClient: ReturnType<typeof createQueryClient>,
  queryKey: readonly unknown[],
  answer: (read: number) => TAnswer,
) => {
  const counter = { reads: 0 };

  const observer = new QueryObserver(queryClient, {
    queryFn: () => {
      counter.reads += 1;

      return answer(counter.reads);
    },
    queryKey,
  });

  return { counter, stop: observer.subscribe(() => null) };
};

describe("a table sync under way", () => {
  test("the objects are read again while they say so, and what a sync changes once it lands", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();

    const list = shown(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
      (read) => ({ objects: [], syncing: read < 3 }),
    );

    const fields = shown(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    const rows = shown(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    context.after(() => {
      list.stop();
      fields.stop();
      rows.stop();
      queryClient.clear();
    });
    const reads = () => [list.counter.reads, fields.counter.reads, rows.counter.reads];
    await settle();
    assert.deepEqual(reads(), [1, 1, 1], "the page's own load");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.deepEqual(reads(), [2, 1, 1], "still syncing: only the list is read");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.deepEqual(reads(), [3, 2, 2], "landed: the fields and the records are read too");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS * 3);
    await settle();
    assert.deepEqual(reads(), [3, 2, 2], "nothing reads on once it landed");
  });

  test("a sync that changed no object or field reads only the sources again once it lands", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();

    const list = shown(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
      (read) => ({ objects: [], schemaVersion: "s1@1", syncing: read < 3 }),
    );

    const sources = shown(
      queryClient,
      orpc.dataSources.list.queryKey({ input: { workspace } }),
      () => ({ dataSources: [] }),
    );

    const rows = shown(
      queryClient,
      orpc.records.list.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    context.after(() => {
      list.stop();
      sources.stop();
      rows.stop();
      queryClient.clear();
    });
    const reads = () => [list.counter.reads, sources.counter.reads, rows.counter.reads];
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.deepEqual(reads(), [3, 2, 1], "landed: the sources' last sync is read, not the records");
  });

  test("a source's sync that changed its fields reads what a sync changes", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();

    const source = shown(
      queryClient,
      orpc.dataSources.get.queryKey({ input: { dataSource: "s1", workspace } }),
      (read) => ({
        dataSource: {
          health: { state: read < 2 ? "syncing" : "ok" },
          schemaChangedAt: read < 2 ? null : "2026-11-20T10:00:00.000Z",
        },
      }),
    );

    const fields = shown(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    context.after(() => {
      source.stop();
      fields.stop();
      queryClient.clear();
    });
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.equal(fields.counter.reads, 2);
  });

  test("a source that says it syncs is followed too, and two reads following one sync land once", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();

    const source = shown(
      queryClient,
      orpc.dataSources.get.queryKey({ input: { dataSource: "s1", workspace } }),
      (read) => ({ dataSource: { health: { state: read < 2 ? "syncing" : "ok" } } }),
    );

    const list = shown(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
      (read) => ({ objects: [], syncing: read < 2 }),
    );

    const fields = shown(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    context.after(() => {
      source.stop();
      list.stop();
      fields.stop();
      queryClient.clear();
    });
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.equal(source.counter.reads >= 2 && list.counter.reads >= 2, true, "both were followed");
    assert.equal(fields.counter.reads, 2, "the fields are read once for the one sync");
  });

  test("a sync that starts as another lands is followed to its own landing", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();

    const list = shown(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
      (read) => ({ objects: [], syncing: read < 2 }),
    );

    const source = shown(
      queryClient,
      orpc.dataSources.get.queryKey({ input: { dataSource: "s1", workspace } }),
      (read) => ({ dataSource: { health: { state: read < 4 ? "syncing" : "ok" } } }),
    );

    const fields = shown(
      queryClient,
      orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
      () => ({}),
    );

    context.after(() => {
      list.stop();
      source.stop();
      fields.stop();
      queryClient.clear();
    });
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.equal(fields.counter.reads, 2, "the first landing");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.equal(fields.counter.reads, 3, "the second sync's landing reads them again");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS * 3);
    await settle();
    assert.equal(fields.counter.reads, 3, "nothing reads on once both landed");
  });

  test("a read that fails while it says so isn't read on", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();
    queryClient.setDefaultOptions({ queries: { retry: false } });

    const list = shown(
      queryClient,
      orpc.objects.list.queryKey({ input: { workspace } }),
      (read) => {
        if (read > 1) {
          throw new Error("down");
        }

        return { objects: [], syncing: true };
      },
    );

    context.after(() => {
      list.stop();
      queryClient.clear();
    });
    await settle();
    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.equal(list.counter.reads, 2, "the failed read");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS * 3);
    await settle();
    assert.equal(list.counter.reads, 2);
  });
});
