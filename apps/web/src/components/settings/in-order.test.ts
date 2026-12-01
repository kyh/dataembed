import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { inOrder } from "./in-order.ts";

describe("reorder", () => {
  test("the list shows in the order a move sends, with what it doesn't name after", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.deepEqual(
      inOrder(items, ["c", "a"]).map((item) => item.id),
      ["c", "a", "b"],
    );
  });
});
