import assert from "node:assert/strict";
import { test } from "node:test";

import { barReducer, FOLDED_BAR, shownIn } from "./bar-state.ts";
import type { BarEvent } from "./bar-state.ts";

const after = (...events: BarEvent[]) => {
  let bar = FOLDED_BAR;

  for (const event of events) {
    bar = barReducer(bar, event);
  }

  return bar;
};

test("a message sent from the folded bar opens a peek, and one sent from an open bar leaves it", () => {
  assert.deepEqual(after("sent"), { kind: "peek" });
  assert.deepEqual(after("expanded", "sent"), { kind: "full" });
});

test("a bar that folds still holds what it showed", () => {
  assert.equal(shownIn(after("expanded", "folded")), "full");
  assert.equal(shownIn(after("sent", "toggled")), "peek");
});

test("an event that changes nothing gives back the same bar", () => {
  const full = after("expanded");

  assert.equal(barReducer(FOLDED_BAR, "folded"), FOLDED_BAR);
  assert.equal(barReducer(full, "expanded"), full);
  assert.equal(barReducer(full, "sent"), full);
});

test("the keyboard opens the whole conversation, and folds it", () => {
  assert.deepEqual(after("toggled"), { kind: "full" });
  assert.equal(after("toggled", "toggled").kind, "folded");
});
