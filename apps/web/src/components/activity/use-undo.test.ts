import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { undoToast } from "./use-undo";

describe("undo toast", () => {
  test("offers Undo for every entry the write logged, at once", () => {
    const undone: string[][] = [];
    const offer = undoToast("Saved", ["a", "b"], (ids) => undone.push(ids));
    assert.ok(offer);
    assert.equal(offer.message, "Saved");
    assert.equal(offer.action.label, "Undo");
    offer.action.onClick();
    assert.deepEqual(undone, [["a", "b"]]);
  });

  test("offers nothing when the write logged nothing", () => {
    assert.equal(
      undoToast("Saved", [], () => assert.fail("nothing to undo")),
      null,
    );
  });
});
