import assert from "node:assert/strict";
import { test } from "node:test";

import { sameOriginPath } from "@repo/contract/workspace/workspace-paths";

import { bridgePairingPath } from "./bridge-pairing-path.ts";

const KEY = "ab".repeat(32);

const asked = () => new URLSearchParams({ computer: "Kim's Mac", key: KEY });

test("a pairing link leads to the confirm in the workspace's Settings, key and computer kept", () => {
  const target = new URL(bridgePairingPath(asked(), "acme-k3x9q0"), "http://app.test");

  assert.equal(target.pathname, "/acme-k3x9q0/settings/data-sources");
  assert.equal(target.searchParams.get("pair"), KEY);
  assert.equal(target.searchParams.get("computer"), "Kim's Mac");
});

test("with no workspace yet, making one returns to the pairing link, which keeps the key", () => {
  const target = new URL(bridgePairingPath(asked(), null), "http://app.test");
  const next = target.searchParams.get("next") ?? "";

  assert.equal(target.pathname, "/workspaces/new");
  assert.equal(sameOriginPath(next), next, "a same-origin path the create flow honours");

  const back = new URL(next, "http://app.test");
  assert.equal(back.pathname, "/bridge/pair");
  assert.equal(back.searchParams.get("key"), KEY);
  assert.equal(back.searchParams.get("computer"), "Kim's Mac");

  const after = new URL(bridgePairingPath(back.searchParams, "new-one-a1b2c3"), "http://app.test");
  assert.equal(after.searchParams.get("pair"), KEY, "once it exists, the confirm opens there");
});
