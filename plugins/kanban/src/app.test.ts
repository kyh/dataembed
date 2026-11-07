import assert from "node:assert/strict";
import { test } from "node:test";

import app from "./app";
import { BoardView } from "./board/board-view";

test("binds the board itself, as anything that loads it later can cost a reload its tabs", () => {
  assert.equal(app.bindings.viewTypes?.board?.Component, BoardView);
});
