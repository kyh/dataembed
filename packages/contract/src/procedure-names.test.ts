import assert from "node:assert/strict";
import { test } from "node:test";

import { RECURSIVE_CLIENT_UNWRAP_KEYS } from "@orpc/client";

import { contract } from "./index.ts";

const SINGLETONS = new Set(["activity", "ai", "schema", "sql", "waitlist"]);

const collections = Object.keys(contract).filter((namespace) => !SINGLETONS.has(namespace));

const nounOf = (collection: string) =>
  `${collection.charAt(0).toUpperCase()}${collection.slice(1, -1)}`;

test("every namespace and procedure name is reachable through the oRPC client", () => {
  assert.ok(RECURSIVE_CLIENT_UNWRAP_KEYS.has("call"));

  for (const [namespace, router] of Object.entries(contract)) {
    assert.ok(!RECURSIVE_CLIENT_UNWRAP_KEYS.has(namespace), namespace);

    for (const name of Object.keys(router)) {
      assert.ok(!RECURSIVE_CLIENT_UNWRAP_KEYS.has(name), `${namespace}.${name}`);
    }
  }
});

test("a namespace is a collection's plural noun, or one of the few singletons", () => {
  for (const namespace of Object.keys(contract)) {
    assert.notEqual(namespace.endsWith("s"), SINGLETONS.has(namespace), namespace);
  }
});

test("no procedure names a collection: a verb on one is that namespace's procedure", () => {
  for (const [namespace, router] of Object.entries(contract)) {
    for (const name of Object.keys(router)) {
      for (const collection of collections) {
        assert.doesNotMatch(
          name,
          new RegExp(`[a-z]${nounOf(collection)}s?(?:[A-Z]|$)`, "u"),
          `${namespace}.${name} names ${collection}`,
        );
      }
    }
  }
});
