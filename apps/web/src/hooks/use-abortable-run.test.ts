import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";

import { abortableRun } from "./use-abortable-run.ts";

test("a second start while one is going answers null and never calls its run", async () => {
  const runs = abortableRun();
  const first = Promise.withResolvers<string>();
  let calls = 0;

  const going = runs.start(async () => await first.promise);

  const second = await runs.start(async () => {
    calls += 1;

    return await Promise.resolve("second");
  });

  assert.equal(second, null);
  first.resolve("first");
  assert.equal(await going, "first");
  assert.equal(calls, 0);
});

test("the slot frees after a run resolves", async () => {
  const runs = abortableRun();

  assert.equal(await runs.start(async () => await Promise.resolve(1)), 1);
  assert.equal(await runs.start(async () => await Promise.resolve(2)), 2);
});

test("the slot frees after a run rejects", async () => {
  const runs = abortableRun();

  await assert.rejects(
    runs.start(async () => await Promise.reject(new Error("refused"))),
    /refused/u,
  );
  assert.equal(await runs.start(async () => await Promise.resolve("next")), "next");
});

test("the slot frees after a run throws before it awaits", async () => {
  const runs = abortableRun();

  await assert.rejects(
    runs.start(() => {
      throw new Error("thrown");
    }),
    /thrown/u,
  );
  assert.equal(await runs.start(async () => await Promise.resolve("next")), "next");
});

test("stop aborts the run going and answers true; with none going it answers false", async () => {
  const runs = abortableRun();
  assert.equal(runs.stop(), false);

  const going = runs.start(async (signal) => {
    await once(signal, "abort");

    return "aborted";
  });

  assert.equal(runs.stop(), true);
  assert.equal(await going, "aborted");
  assert.equal(runs.stop(), false);
});

test("the slot stays taken until a stopped run settles", async () => {
  const runs = abortableRun();
  const held = Promise.withResolvers<string>();
  const signals: AbortSignal[] = [];

  const going = runs.start(async (signal) => {
    signals.push(signal);

    return await held.promise;
  });

  runs.stop();
  assert.equal(signals[0]?.aborted, true);
  assert.equal(await runs.start(async () => await Promise.resolve("early")), null);
  held.resolve("settled");
  assert.equal(await going, "settled");
  assert.equal(await runs.start(async () => await Promise.resolve("later")), "later");
});
