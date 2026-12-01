import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isCronCall } from "./cron.ts";

describe("cron calls", () => {
  test("only the bearer of the secret is the cron", () => {
    assert.equal(isCronCall("Bearer s3cret", "s3cret"), true);
    assert.equal(isCronCall("Bearer other", "s3cret"), false);
    assert.equal(isCronCall("Bearer s3cret2", "s3cret"), false);
    assert.equal(isCronCall("s3cret", "s3cret"), false);
    assert.equal(isCronCall(null, "s3cret"), false);
  });

  test("with no secret set, nobody is", () => {
    assert.equal(isCronCall("Bearer "), false);
    assert.equal(isCronCall("Bearer ", ""), false);
    assert.equal(isCronCall("Bearer undefined"), false);
  });
});
