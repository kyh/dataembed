import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, it } from "node:test";
import { setImmediate as settle } from "node:timers/promises";

import { mapWithConcurrency } from "./map-with-concurrency";

/** A call held until the test opens its gate. */
const gate = () => {
  const target = new EventTarget();
  const opened = once(target, "open");
  return { open: () => target.dispatchEvent(new Event("open")), opened };
};

/** Tracks when `promise` settles, without handling its outcome. */
const watch = <T>(promise: Promise<T>) => {
  const state = { settled: false };
  const watched = (async () => {
    try {
      return await promise;
    } finally {
      state.settled = true;
    }
  })();
  return { state, watched };
};

describe("mapWithConcurrency", () => {
  it("maps in input order with at most `limit` calls in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (item) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await settle();
      inFlight -= 1;
      return item * 10;
    });
    assert.deepEqual(results, [10, 20, 30, 40, 50, 60, 70]);
    assert.equal(peak, 3);
  });

  it("starts nothing more after a call fails, and rejects once the calls in flight settle", async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const gates = [gate(), gate()];
    const { state, watched } = watch(
      mapWithConcurrency([0, 1, 2, 3, 4, 5], 3, async (item) => {
        started.push(item);
        if (item === 0) {
          throw new Error("item 0 failed");
        }
        await gates[item - 1]?.opened;
        finished.push(item);
        return item;
      }),
    );

    await settle();
    assert.deepEqual(started, [0, 1, 2]);
    assert.equal(state.settled, false);
    gates[0]?.open();
    await settle();
    assert.deepEqual(finished, [1]);
    assert.equal(state.settled, false);
    gates[1]?.open();
    await assert.rejects(watched, { message: "item 0 failed" });
    assert.deepEqual(finished, [1, 2]);
    assert.deepEqual(started, [0, 1, 2]);
  });

  it("rejects with the first failure when several calls fail", async () => {
    const later = gate();
    const mapped = watch(
      mapWithConcurrency([0, 1, 2], 3, async (item) => {
        if (item === 1) {
          throw new Error("item 1 failed first");
        }
        await later.opened;
        throw new Error(`item ${item} failed later`);
      }),
    );
    await settle();
    later.open();
    await assert.rejects(mapped.watched, { message: "item 1 failed first" });
  });
});
