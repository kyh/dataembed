import assert from "node:assert/strict";
import { test } from "node:test";

import { hostKindOf, isComputerHost } from "./host-kind.ts";

test("a host is this computer's, a private network's, a bare service name, or the internet's", () => {
  const kinds = {
    "0.0.0.0": "local",
    "10.0.4.2": "private",
    "100.101.102.103": "private",
    "100.128.0.1": "public",
    "127.0.0.1": "local",
    "127.8.0.9": "local",
    "172.15.0.1": "public",
    "172.20.1.1": "private",
    "192.168.1.20": "private",
    "[::1]": "local",
    "db.example.com": "public",
    "db.internal": "private",
    "db.tailnet-1234.ts.net": "private",
    "fd7a:115c:a1e0::1": "private",
    "kims-mac.local": "private",
    LOCALHOST: "local",
    postgres: "service",
    "warehouse.corp.example.net": "public",
    "xyz.supabase.co": "public",
  } as const;

  for (const [host, kind] of Object.entries(kinds)) {
    assert.equal(hostKindOf(host), kind, host);
  }
});

test("only a host the internet reaches goes direct; nothing typed yet is no computer's", () => {
  assert.equal(isComputerHost("localhost"), true);
  assert.equal(isComputerHost("100.64.0.1"), true);
  assert.equal(isComputerHost("db.example.com"), false);
  assert.equal(isComputerHost("  "), false);
});
