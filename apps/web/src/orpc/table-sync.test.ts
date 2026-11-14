// First: TanStack Query polls only in a browser, which it decides when it loads.
import "@/testing/browser";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { QueryObserver } from "@tanstack/react-query";

import { orpc } from "./client";
import { createQueryClient, TABLE_SYNC_POLL_MS } from "./query-client";

const workspace = "acme-abc123";

describe("a table sync under way", () => {
  test("the objects are read again while they say so, and their fields once it lands", async (context) => {
    context.mock.timers.enable({ apis: ["setInterval"] });
    const queryClient = createQueryClient();
    const answers = [true, true, false].map((syncing) => ({ objects: [], syncing }));
    let listings = 0;
    const list = new QueryObserver(queryClient, {
      queryFn: () => {
        listings += 1;
        return answers[listings - 1] ?? { objects: [], syncing: false };
      },
      queryKey: orpc.objects.list.queryKey({ input: { workspace } }),
    });
    const stopListing = list.subscribe(() => null);
    let fieldReads = 0;
    const fields = new QueryObserver(queryClient, {
      queryFn: () => {
        fieldReads += 1;
        return {};
      },
      queryKey: orpc.objects.get.queryKey({ input: { object: "deals", workspace } }),
    });
    const stopFields = fields.subscribe(() => null);
    // In a browser the cache holds timers of its own: without this the process never ends.
    context.after(() => {
      stopListing();
      stopFields();
      queryClient.clear();
    });
    await settle();
    assert.deepEqual([listings, fieldReads], [1, 1], "the page's own load");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.deepEqual([listings, fieldReads], [2, 1], "still syncing: only the list is read");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS);
    await settle();
    assert.deepEqual([listings, fieldReads], [3, 2], "landed: the fields are read too");

    context.mock.timers.tick(TABLE_SYNC_POLL_MS * 3);
    await settle();
    assert.deepEqual([listings, fieldReads], [3, 2], "nothing reads on once it landed");
  });
});
