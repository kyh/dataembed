import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MAX_UNDO_STEPS, NO_UNDO_STEPS, took, undid, wrote } from "./undo-steps";
import type { UndoSteps } from "./undo-steps";

const latest = (steps: UndoSteps, direction: "redo" | "undo") => {
  const step = steps[direction].at(-1);
  assert.ok(step, `something to ${direction}`);
  return step;
};

describe("the grid's undo steps", () => {
  test("an undo's own entries redo it, and a redo's undo it again", () => {
    const write = ["a1"];
    let steps = wrote(NO_UNDO_STEPS, write);
    assert.equal(latest(steps, "undo"), write);

    steps = undid(took(steps, "undo", write), "undo", ["u1"]);
    assert.deepEqual(steps, { redo: [["u1"]], undo: [] });

    steps = undid(took(steps, "redo", latest(steps, "redo")), "redo", ["r1"]);
    assert.deepEqual(steps, { redo: [], undo: [["r1"]] });
  });

  test("a new write ends what could be redone", () => {
    const write = ["a1"];
    const undone = undid(took(wrote(NO_UNDO_STEPS, write), "undo", write), "undo", ["u1"]);
    assert.deepEqual(wrote(undone, ["b1"]), { redo: [], undo: [["b1"]] });
  });

  test("a write that logged nothing is no step", () => {
    assert.equal(wrote(NO_UNDO_STEPS, []), NO_UNDO_STEPS);
  });

  test("a toast's Undo takes its own write, wherever it is in the stack", () => {
    const first = ["a1"];
    const second = ["b1", "b2"];
    const steps = wrote(wrote(NO_UNDO_STEPS, first), second);
    assert.deepEqual(took(steps, "undo", first).undo, [second]);
  });

  test("a refused step stays out of both stacks", () => {
    const write = ["a1"];
    assert.deepEqual(took(wrote(NO_UNDO_STEPS, write), "undo", write), NO_UNDO_STEPS);
  });

  test(`keeps the last ${MAX_UNDO_STEPS} writes`, () => {
    let steps = NO_UNDO_STEPS;
    for (let index = 0; index <= MAX_UNDO_STEPS; index += 1) {
      steps = wrote(steps, [`w${index}`]);
    }
    assert.equal(steps.undo.length, MAX_UNDO_STEPS);
    assert.deepEqual(steps.undo[0], ["w1"]);
  });
});
