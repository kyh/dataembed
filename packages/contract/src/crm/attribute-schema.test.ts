import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { newOptionColor } from "./attribute-schema";

describe("newOptionColor", () => {
  test("new options take the most distinct colors first, then cycle", () => {
    assert.deepEqual(
      [0, 1, 2, 9, 10].map((index) => newOptionColor(index)),
      ["blue", "green", "amber", "gray", "blue"],
    );
  });
});
