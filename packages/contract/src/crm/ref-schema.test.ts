import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isUuid } from "./ref-schema";

describe("isUuid", () => {
  test("tells an id from a slug or a name", () => {
    assert.equal(isUuid("00000000-0000-4000-8000-000000000001"), true);
    assert.equal(isUuid("people"), false);
    assert.equal(isUuid("Production CRM"), false);
  });
});
