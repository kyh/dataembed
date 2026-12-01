import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hasContent } from "./has-content.ts";

describe("hasContent", () => {
  test("what React renders nothing for is no content", () => {
    assert.deepEqual([undefined, null, false, true, ""].map(hasContent), [
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  test("text, numbers and elements are content", () => {
    assert.deepEqual(["Hi", 0, 3].map(hasContent), [true, true, true]);
  });
});
