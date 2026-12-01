import assert from "node:assert/strict";
import { test } from "node:test";

import { nextLabel } from "./window-place.ts";

test("a new window takes the lowest label free", () => {
  assert.equal(nextLabel(["main"]), "window-2");
  assert.equal(nextLabel(["main", "window-2"]), "window-3");
  assert.equal(nextLabel(["main", "window-3"]), "window-2");
  assert.equal(nextLabel([]), "window-2");
  assert.equal(nextLabel(["window-2", "window-4", "main"]), "window-3");
});
