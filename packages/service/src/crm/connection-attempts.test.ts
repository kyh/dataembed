import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { takeConnectionAttempt } from "./connection-attempts";

describe("connection attempt cap", () => {
  test("allows a burst per workspace, then refuses until the window passes", () => {
    const start = 1_000_000;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      takeConnectionAttempt("org-a", start + attempt);
    }
    assert.throws(() => takeConnectionAttempt("org-a", start + 30_000), {
      code: "TOO_MANY_REQUESTS",
    });
    takeConnectionAttempt("org-b", start + 30_000);
    takeConnectionAttempt("org-a", start + 60_001);
  });
});
