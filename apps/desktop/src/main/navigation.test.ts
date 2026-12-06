import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  allowedOrigins,
  keeps,
  mayDownload,
  opensExternally,
  retriesLoad,
  retryDelayOf,
  route,
} from "./navigation.ts";

const APP = "https://www.dataembed.com/";

describe("what a window loads", () => {
  test("keeps the app's origin on any path", () => {
    assert.ok(keeps("https://www.dataembed.com/acme/objects/deals?view=1", allowedOrigins(APP)));
  });

  test("compares origins, not prefixes", () => {
    const local = allowedOrigins("http://localhost:3000/");
    assert.ok(!keeps("http://localhost:30001/", local));
    assert.ok(!keeps("https://localhost:3000/", local));
    assert.ok(!keeps("https://app.dataembed.com/", allowedOrigins(APP)));
    assert.ok(!keeps("https://www.dataembed.com.example.com/", allowedOrigins(APP)));
  });

  test("lets the apex redirect through to www", () => {
    assert.ok(keeps("https://dataembed.com/api/auth/callback/github?code=1", allowedOrigins(APP)));
    assert.ok(!keeps("http://dataembed.com/", allowedOrigins(APP)));
  });

  test("keeps the sign-in provider", () => {
    assert.ok(keeps("https://github.com/login/oauth/authorize", allowedOrigins(APP)));
    assert.ok(!keeps("https://gist.github.com/", allowedOrigins(APP)));
  });

  test("keeps documents the page wrote", () => {
    assert.ok(keeps("about:srcdoc", allowedOrigins(APP)));
    assert.ok(keeps("about:blank", allowedOrigins(APP)));
    assert.ok(!keeps("about:config", allowedOrigins(APP)));
  });

  test("refuses every other navigation in place", () => {
    for (const other of [
      "https://example.com/",
      "mailto:someone@example.com",
      "file:///etc/passwd",
      "data:text/html,hi",
      "blob:null/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11",
      "not a url",
    ]) {
      assert.ok(!keeps(other, allowedOrigins(APP)), other);
    }
  });

  test("opens web pages and mail in the system, nothing else", () => {
    assert.ok(opensExternally("https://example.com/"));
    assert.ok(opensExternally("http://example.com/"));
    assert.ok(opensExternally("mailto:someone@example.com"));
    assert.ok(!opensExternally("file:///Applications/"));
    assert.ok(!opensExternally("x-apple.systempreferences:"));
    assert.ok(!opensExternally("data:text/html,hi"));
  });

  test("routes stay on the app's origin", () => {
    assert.equal(
      route(APP, "/acme/settings/ai?tab=1#approvals"),
      "https://www.dataembed.com/acme/settings/ai?tab=1#approvals",
    );

    for (const refused of [
      "",
      "acme",
      "//example.com/",
      "/\\example.com/",
      "https://example.com/",
      "/acme\nx",
      "/acme objects",
      `/${"a".repeat(2048)}`,
    ]) {
      assert.equal(route(APP, refused), null, JSON.stringify(refused));
    }
  });

  test("downloads only what the app makes", () => {
    assert.ok(
      mayDownload("blob:https://www.dataembed.com/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11", APP),
    );
    assert.ok(mayDownload("https://www.dataembed.com/export.csv", APP));
    assert.ok(!mayDownload("blob:null/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11", APP));
    assert.ok(!mayDownload("blob:https://example.com/0b0e4c5e-6c3f-4a52-9a43-3f1e2f1b1a11", APP));
    assert.ok(!mayDownload("data:text/csv,a,b", APP));
    assert.ok(!mayDownload("https://github.com/x.zip", APP));
  });
});

describe("a page that failed to load", () => {
  test("is retried when the server couldn't be reached", () => {
    for (const code of [-21, -102, -105, -106, -109, -118, -137]) {
      assert.ok(retriesLoad(code), String(code));
    }
  });

  test("is left alone when it was aborted, refused by a certificate or failed otherwise", () => {
    for (const code of [-3, -200, -202, -501, 0, -1]) {
      assert.ok(!retriesLoad(code), String(code));
    }
  });

  test("waits twice as long after each failure in a row, never more than 30 seconds", () => {
    assert.deepEqual(
      [0, 1, 2, 3, 4, 5, 20].map(retryDelayOf),
      [2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000],
    );
  });
});
