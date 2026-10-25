import assert from "node:assert/strict";
import { test } from "node:test";

import { isAdminRole } from "./workspace-role";

test("owners and admins manage the workspace; members and API keys don't", () => {
  assert.equal(isAdminRole("owner"), true);
  assert.equal(isAdminRole("admin"), true);
  assert.equal(isAdminRole("member"), false);
  assert.equal(isAdminRole("api_key"), false);
});
