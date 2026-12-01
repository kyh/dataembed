import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { APP_ENTRY_PATH } from "@repo/contract/workspace/workspace-paths";

import { authPageHref, firstSearchParam, safeNextPath } from "./next-path.ts";

describe("safeNextPath", () => {
  test("keeps a same-origin path with its query and hash", () => {
    assert.equal(
      safeNextPath("/acme-k3x9q0/objects/deals?view=x#y"),
      "/acme-k3x9q0/objects/deals?view=x#y",
    );
  });

  test("keeps an invite link unchanged", () => {
    assert.equal(safeNextPath("/invite/abc123"), "/invite/abc123");
  });

  test("never returns a path that leaves the site", () => {
    const payloads = [
      "//evil.com",
      String.raw`/\evil.com`,
      "https://evil.com",
      "evil.com",
      "/.//evil.com",
      "/..//evil.com",
      "/%2e//evil.com",
      "/%2e%2e//evil.com",
      "/a/..//evil.com",
      String.raw`/./\evil.com`,
    ];

    for (const payload of payloads) {
      assert.equal(safeNextPath(payload), APP_ENTRY_PATH, payload);
    }
  });

  test("falls back to the app's entry (the workspace used last) without a usable value", () => {
    assert.equal(APP_ENTRY_PATH, "/workspaces");
    assert.equal(safeNextPath(""), APP_ENTRY_PATH);
    assert.equal(safeNextPath(null), APP_ENTRY_PATH);
    assert.equal(safeNextPath([]), APP_ENTRY_PATH);
  });

  test("reads only the first of a repeated key", () => {
    assert.equal(safeNextPath(["//evil.com", "/acme-k3x9q0/objects/deals"]), APP_ENTRY_PATH);
    assert.equal(
      safeNextPath(["/acme-k3x9q0/objects/deals", "//evil.com"]),
      "/acme-k3x9q0/objects/deals",
    );
  });
});

describe("firstSearchParam", () => {
  test("narrows every shape Next hands over", () => {
    assert.equal(firstSearchParam("/a"), "/a");
    assert.equal(firstSearchParam(["/a", "/b"]), "/a");
    assert.equal(firstSearchParam([]), undefined);
    assert.equal(firstSearchParam(null), undefined);
  });
});

describe("authPageHref", () => {
  test("carries a safe next to the other auth page", () => {
    assert.equal(
      authPageHref("/auth/register", "/invite/abc"),
      "/auth/register?next=%2Finvite%2Fabc",
    );
    assert.equal(
      authPageHref("/auth/login", "/acme-k3x9q0/objects/deals?view=x"),
      "/auth/login?next=%2Facme-k3x9q0%2Fobjects%2Fdeals%3Fview%3Dx",
    );
  });

  test("is the plain page without a next, or with the default or an unsafe one", () => {
    assert.equal(authPageHref("/auth/register", null), "/auth/register");
    assert.equal(authPageHref("/auth/login", APP_ENTRY_PATH), "/auth/login");
    assert.equal(authPageHref("/auth/login", "/.//evil.com"), "/auth/login");
  });

  test("carries an app's signed OAuth query whole, in place of a next", () => {
    assert.equal(
      authPageHref("/auth/login", null, "client_id=c&sig=s"),
      "/auth/login?client_id=c&sig=s",
    );
    assert.equal(
      authPageHref("/auth/register", "/invite/abc", "client_id=c&sig=s"),
      "/auth/register?client_id=c&sig=s",
    );
  });
});
