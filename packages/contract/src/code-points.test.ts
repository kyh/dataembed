import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { codePointsOf } from "./code-points.ts";

describe("codePointsOf", () => {
  it("keeps an astral character whole and counts line breaks", () => {
    assert.deepEqual(codePointsOf("a😀\nb"), ["a", "😀", "\n", "b"]);
  });

  it("is empty for empty text", () => {
    assert.deepEqual(codePointsOf(""), []);
  });
});
