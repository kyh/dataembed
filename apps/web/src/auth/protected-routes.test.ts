import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isProtectedPath, loginPathFor } from "./protected-routes";

describe("protected routes", () => {
  it("matches the gated pages exactly", () => {
    assert.equal(isProtectedPath("/websets"), true);
    assert.equal(isProtectedPath("/new"), true);
    assert.equal(isProtectedPath("/websets/x"), false);
    assert.equal(isProtectedPath("/"), false);
  });

  it("sends signed-out visitors to login with an encoded next", () => {
    assert.equal(loginPathFor("/websets"), "/auth/login?next=%2Fwebsets");
  });
});
