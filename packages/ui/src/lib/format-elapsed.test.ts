import assert from "node:assert/strict";
import { test } from "node:test";

import { formatElapsed } from "./format-elapsed.ts";

test("formatElapsed rounds to tenths before it splits off the minutes", () => {
  const cases = [
    [-5, "0.0s"],
    [1234, "1.2s"],
    [59_949, "59.9s"],
    [59_950, "1m 0.0s"],
    [59_960, "1m 0.0s"],
    [61_234, "1m 1.2s"],
    [119_960, "2m 0.0s"],
  ] as const;

  for (const [milliseconds, shown] of cases) {
    assert.equal(formatElapsed(milliseconds), shown, `${milliseconds}ms`);
  }
});
