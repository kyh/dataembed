import assert from "node:assert/strict";
import { test } from "node:test";

import { contract } from "./index";

/**
 * Keys the oRPC client's proxy answers itself instead of with a procedure
 * (`RECURSIVE_CLIENT_UNWRAP_KEYS` in `@orpc/client`, not exported): a procedure named one of these
 * is unreachable from the browser (`orpc.schema.apply` is undefined there), though server-side
 * calls of it work.
 */
const CLIENT_PROXY_KEYS = new Set([
  "apply",
  "bind",
  "call",
  "then",
  "toJSON",
  "toString",
  "valueOf",
]);

test("every namespace and procedure name is reachable through the oRPC client", () => {
  for (const [namespace, router] of Object.entries(contract)) {
    assert.ok(!CLIENT_PROXY_KEYS.has(namespace), namespace);
    for (const name of Object.keys(router)) {
      assert.ok(!CLIENT_PROXY_KEYS.has(name), `${namespace}.${name}`);
    }
  }
});
