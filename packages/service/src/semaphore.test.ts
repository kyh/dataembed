import assert from "node:assert/strict";
import { once } from "node:events";
import { describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { createSemaphore } from "./semaphore";

/** A piece of work that holds its slot until released; records when it started. */
const holdable = (log: string[], name: string) => {
  const gate = new AbortController();
  return {
    release: () => {
      gate.abort();
    },
    work: async () => {
      log.push(name);
      if (!gate.signal.aborted) {
        await once(gate.signal, "abort");
      }
      return name;
    },
  };
};

/** Lets every pending promise callback run. */
const settle = () => sleep(0);

describe("createSemaphore", () => {
  test("at most `max` hold a slot, the rest wait in arrival order", async () => {
    const semaphore = createSemaphore(2);
    const log: string[] = [];
    const holders = ["a", "b", "c", "d"].map((name) => holdable(log, name));
    const running = holders.map((holder) => semaphore.use(holder.work));
    await settle();
    assert.deepEqual(log, ["a", "b"]);
    holders[1]?.release();
    await settle();
    assert.deepEqual(log, ["a", "b", "c"]);
    for (const holder of holders) {
      holder.release();
    }
    assert.deepEqual(await Promise.all(running), ["a", "b", "c", "d"]);
  });

  test("at most `perKeyMax` hold a slot per key, even with slots free", async () => {
    const semaphore = createSemaphore(4, { perKeyMax: 2 });
    const log: string[] = [];
    const holders = ["a1", "a2", "a3", "b1"].map((name) => holdable(log, name));
    const running = holders.map((holder) =>
      semaphore.use(holder.work, { key: holder === holders[3] ? "B" : "A" }),
    );
    await settle();
    assert.deepEqual(log, ["a1", "a2", "b1"], "a3 waits although a slot is free");
    holders[0]?.release();
    await settle();
    assert.deepEqual(log, ["a1", "a2", "b1", "a3"]);
    for (const holder of holders) {
      holder.release();
    }
    await Promise.all(running);
  });

  test("a freed slot goes round-robin to the next key with a waiter", async () => {
    const semaphore = createSemaphore(1);
    const log: string[] = [];
    const first = holdable(log, "first");
    const holders = ["a1", "a2", "a3", "b1"].map((name) => holdable(log, name));
    const running = [
      semaphore.use(first.work, { key: "X" }),
      ...holders.map((holder) =>
        semaphore.use(holder.work, { key: holder === holders[3] ? "B" : "A" }),
      ),
    ];
    await settle();
    first.release();
    await settle();
    assert.deepEqual(log, ["first", "a1"]);
    holders[0]?.release();
    await settle();
    assert.deepEqual(log, ["first", "a1", "b1"], "B's waiter goes before A's second");
    holders[3]?.release();
    await settle();
    holders[1]?.release();
    await settle();
    assert.deepEqual(log, ["first", "a1", "b1", "a2", "a3"]);
    holders[2]?.release();
    await Promise.all(running);
  });

  test("an aborted waiter leaves the queue with the signal's reason and holds no slot", async () => {
    const semaphore = createSemaphore(1);
    const log: string[] = [];
    const holder = holdable(log, "holder");
    const held = semaphore.use(holder.work, { key: "A" });
    const controller = new AbortController();
    const reason = new Error("gave up");
    const aborted = semaphore.use(() => sleep(0, "never"), {
      key: "B",
      signal: controller.signal,
    });
    const next = holdable(log, "next");
    const waiting = semaphore.use(next.work, { key: "B" });
    controller.abort(reason);
    await assert.rejects(aborted, (error) => error === reason);
    holder.release();
    await held;
    await settle();
    assert.deepEqual(log, ["holder", "next"]);
    next.release();
    await waiting;
    // Every slot is free again: a holder starts at once.
    const after = holdable(log, "after");
    const later = semaphore.use(after.work);
    await settle();
    assert.deepEqual(log, ["holder", "next", "after"]);
    after.release();
    await later;
    // A signal that already aborted gives up without waiting, even with a slot free.
    await assert.rejects(
      semaphore.use(() => sleep(0, "never"), { signal: AbortSignal.abort(reason) }),
      (error) => error === reason,
    );
  });

  test("work that throws frees its slot", async () => {
    const semaphore = createSemaphore(1, { perKeyMax: 1 });
    await assert.rejects(
      semaphore.use(() => Promise.reject(new Error("failed")), { key: "A" }),
      /failed/u,
    );
    const started = Date.now();
    const result = await Promise.race([
      semaphore.use(() => sleep(0, "ran"), { key: "A" }),
      sleep(500, "stuck"),
    ]);
    assert.equal(result, "ran");
    assert.ok(Date.now() - started < 500);
  });
});
