import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { inOrder, moved } from "./reorder";

describe("reorder", () => {
  test("a move takes one id out and puts it back at its new place", () => {
    assert.deepEqual(moved(["a", "b", "c"], 2, 1), ["a", "c", "b"]);
    assert.deepEqual(moved(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
  });

  test("the list shows in the order a move sends, with what it doesn't name after", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.deepEqual(
      inOrder(items, ["c", "a"]).map((item) => item.id),
      ["c", "a", "b"],
    );
  });
});
