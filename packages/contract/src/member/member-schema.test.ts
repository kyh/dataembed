import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { roleInSentence } from "./member-schema.ts";

describe("roleInSentence", () => {
  test("uses the right article", () => {
    assert.equal(roleInSentence("member"), "a member");
    assert.equal(roleInSentence("admin"), "an admin");
    assert.equal(roleInSentence("owner"), "an owner");
    assert.equal(roleInSentence("viewer"), "a viewer");
  });
});
