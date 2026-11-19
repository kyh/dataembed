import assert from "node:assert/strict";
import { test } from "node:test";

import { RECURSIVE_CLIENT_UNWRAP_KEYS } from "@orpc/client";

import { contract } from "./index";

test("every namespace and procedure name is reachable through the oRPC client", () => {
  assert.ok(RECURSIVE_CLIENT_UNWRAP_KEYS.has("call"));

  for (const [namespace, router] of Object.entries(contract)) {
    assert.ok(!RECURSIVE_CLIENT_UNWRAP_KEYS.has(namespace), namespace);

    for (const name of Object.keys(router)) {
      assert.ok(!RECURSIVE_CLIENT_UNWRAP_KEYS.has(name), `${namespace}.${name}`);
    }
  }
});
