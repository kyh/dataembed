import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createConnectionHold, readLink } from "./links.ts";

describe("the links the OS hands the app", () => {
  test("a dataembed link names a path of the web app", () => {
    assert.deepEqual(readLink("dataembed://acme/objects/deals?view=1#top"), {
      kind: "route",
      path: "/acme/objects/deals?view=1#top",
    });
    assert.deepEqual(readLink("dataembed:///acme/settings/ai"), {
      kind: "route",
      path: "/acme/settings/ai",
    });
    assert.deepEqual(readLink("dataembed://acme"), { kind: "route", path: "/acme" });
  });

  test("a dataembed link never names another host", () => {
    assert.equal(readLink("dataembed://example.com:443/"), null);
    assert.equal(readLink("dataembed://someone:secret@acme/"), null);
    assert.equal(readLink("https://example.com/"), null);
    assert.equal(readLink("file:///etc/passwd"), null);
    assert.equal(readLink("not a link"), null);
  });

  test("a postgres link is a connection string, kept whole", () => {
    const url = "postgres://kim:secret@localhost:5432/crm?sslmode=disable";

    assert.deepEqual(readLink(url), { connection: url, kind: "connection" });
    assert.deepEqual(readLink("postgresql://localhost/crm"), {
      connection: "postgresql://localhost/crm",
      kind: "connection",
    });
    assert.equal(readLink(`postgres://localhost/${"a".repeat(4096)}`), null);
  });

  test("a connection is taken once, within five minutes", () => {
    const hold = createConnectionHold();

    hold.keep("postgres://a", 0);
    assert.equal(hold.take(1000), "postgres://a");
    assert.equal(hold.take(1000), null);

    hold.keep("postgres://b", 0);
    assert.equal(hold.take(5 * 60 * 1000 + 1), null);

    hold.keep("postgres://c", 0);
    hold.keep("postgres://d", 10);
    assert.equal(hold.take(20), "postgres://d", "a newer link replaces the one held");
  });
});
