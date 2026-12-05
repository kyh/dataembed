import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setImmediate as settled } from "node:timers/promises";

import { runInOrder } from "@repo/contract/run-in-order";

import { MAX_UNDO_STEPS, undoSteps } from "./undo-steps.ts";
import type { ActivityIds, TakeBack } from "./undo-steps.ts";

const fakeUndo = () => {
  const asked: ActivityIds[] = [];

  const takeBack: TakeBack = async (entries) => {
    asked.push(entries);

    return await Promise.resolve([`u${asked.length}`]);
  };

  return { asked, takeBack };
};

const refusing: TakeBack = async () => await Promise.reject(new Error("CONFLICT"));

describe("the grid's undo steps", () => {
  test("an undo's own entries redo it, and a redo's undo it again", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    steps.wrote(Promise.resolve(["a1"]));

    assert.deepEqual(await steps.take("undo", activity.takeBack), {
      kind: "taken",
      logged: ["u1"],
    });
    assert.deepEqual(await steps.take("redo", activity.takeBack), {
      kind: "taken",
      logged: ["u2"],
    });
    assert.deepEqual(await steps.take("undo", activity.takeBack), {
      kind: "taken",
      logged: ["u3"],
    });
    assert.deepEqual(activity.asked, [["a1"], ["u1"], ["u2"]]);
    assert.deepEqual(await steps.take("undo", activity.takeBack), { kind: "none" });
  });

  test("undo takes a write still saving, once it answers", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    steps.wrote(Promise.resolve(["a1"]));
    const saving = Promise.withResolvers<ActivityIds>();
    steps.wrote(saving.promise);

    const undoing = steps.take("undo", activity.takeBack);
    saving.resolve(["b1"]);
    assert.deepEqual(await undoing, { kind: "taken", logged: ["u1"] });
    assert.deepEqual(activity.asked, [["b1"]]);
  });

  test("a write answering after it was undone keeps its redo", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    const saving = Promise.withResolvers<ActivityIds>();
    steps.wrote(saving.promise);
    const undoing = steps.take("undo", activity.takeBack);
    saving.resolve(["b1"]);
    await undoing;

    assert.deepEqual(await steps.take("redo", activity.takeBack), {
      kind: "taken",
      logged: ["u2"],
    });
    assert.deepEqual(activity.asked, [["b1"], ["u1"]]);
  });

  test("a new write ends what could be redone", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    steps.wrote(Promise.resolve(["a1"]));
    await steps.take("undo", activity.takeBack);
    steps.wrote(Promise.resolve(["b1"]));

    assert.deepEqual(await steps.take("redo", activity.takeBack), { kind: "none" });
  });

  test("a write that failed or logged nothing has nothing to take back, and leaves its stack", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    steps.wrote(Promise.resolve(["a1"]));
    const failing = Promise.withResolvers<ActivityIds>();
    steps.wrote(failing.promise);

    const undoing = steps.take("undo", activity.takeBack);
    failing.reject(new Error("refused"));
    assert.deepEqual(await undoing, { kind: "none" });

    steps.wrote(Promise.resolve([]));
    steps.wrote(Promise.reject(new Error("refused")));
    await settled();
    assert.deepEqual(await steps.take("undo", activity.takeBack), {
      kind: "taken",
      logged: ["u1"],
    });
    assert.deepEqual(activity.asked, [["a1"]]);
  });

  test("a toast's Undo takes its own write, wherever it is in the stack", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    const first = steps.wrote(Promise.resolve(["a1"]));
    steps.wrote(Promise.resolve(["b1", "b2"]));

    await steps.take("undo", activity.takeBack, first);
    await steps.take("undo", activity.takeBack);
    assert.deepEqual(activity.asked, [["a1"], ["b1", "b2"]]);
  });

  test("a toast's Undo takes nothing once its write was undone", async () => {
    const steps = undoSteps();
    const activity = fakeUndo();
    const step = steps.wrote(Promise.resolve(["a1"]));

    await steps.take("undo", activity.takeBack);
    assert.deepEqual(await steps.take("undo", activity.takeBack, step), { kind: "none" });
    assert.deepEqual(activity.asked, [["a1"]]);
    assert.deepEqual(await steps.take("redo", activity.takeBack), {
      kind: "taken",
      logged: ["u2"],
    });
  });

  test("a refused step stays out of both stacks", async () => {
    const steps = undoSteps();
    steps.wrote(Promise.resolve(["a1"]));

    assert.deepEqual(await steps.take("undo", refusing), { kind: "failed" });
    await settled();
    assert.deepEqual(await steps.take("undo", refusing), { kind: "none" });
    assert.deepEqual(await steps.take("redo", refusing), { kind: "none" });
  });

  test(`keeps the last ${MAX_UNDO_STEPS} writes`, async () => {
    const steps = undoSteps();
    const activity = fakeUndo();

    for (let index = 0; index <= MAX_UNDO_STEPS; index += 1) {
      steps.wrote(Promise.resolve([`w${index}`]));
    }

    await runInOrder(
      Array.from({ length: MAX_UNDO_STEPS }, (_, index) => index),
      async () => await steps.take("undo", activity.takeBack),
    );

    assert.deepEqual(activity.asked.at(-1), ["w1"]);
    assert.deepEqual(await steps.take("undo", activity.takeBack), { kind: "none" });
  });
});
