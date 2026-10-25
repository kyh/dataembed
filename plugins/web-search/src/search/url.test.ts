import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hostKey, normalizeUrl, pageKey, parseWebUrl } from "./url";

describe("normalizeUrl", () => {
  it("drops the fragment, www and a trailing slash", () => {
    assert.equal(normalizeUrl("https://www.Acme.com/About/#team"), "https://acme.com/About");
    assert.equal(normalizeUrl("https://acme.com/products/"), "https://acme.com/products");
  });

  it("keeps the root path", () => {
    assert.equal(normalizeUrl("https://acme.com"), "https://acme.com/");
    assert.equal(normalizeUrl("https://acme.com/"), "https://acme.com/");
  });

  it("removes tracking parameters but keeps meaningful ones", () => {
    assert.equal(
      normalizeUrl("https://acme.com/p?id=7&utm_source=x&utm_medium=y&gclid=z"),
      "https://acme.com/p?id=7",
    );
    assert.equal(normalizeUrl("https://acme.com/?fbclid=1"), "https://acme.com/");
  });

  it("accepts bare domains as https", () => {
    assert.equal(normalizeUrl("acme.com/pricing"), "https://acme.com/pricing");
    assert.equal(normalizeUrl("  www.acme.com  "), "https://acme.com/");
  });

  it("makes equivalent URLs equal", () => {
    assert.equal(
      normalizeUrl("http://www.acme.com/team/#x"),
      normalizeUrl("http://acme.com/team?utm_campaign=launch"),
    );
  });

  it("rejects non-web URLs and garbage", () => {
    assert.equal(normalizeUrl("mailto:hi@acme.com"), null);
    assert.equal(normalizeUrl(["javascript", "alert(1)"].join(":")), null);
    assert.equal(normalizeUrl("ftp://acme.com/file"), null);
    assert.equal(normalizeUrl("not a url"), null);
    assert.equal(normalizeUrl(""), null);
    assert.equal(normalizeUrl("localhost"), null);
  });
});

describe("hostKey", () => {
  it("returns the lowercased host without www", () => {
    assert.equal(hostKey("https://WWW.Acme.com/a/b"), "acme.com");
    assert.equal(hostKey("blog.acme.com"), "blog.acme.com");
  });

  it("returns null for non-web input", () => {
    assert.equal(hostKey("mailto:x@acme.com"), null);
  });
});

describe("parseWebUrl", () => {
  it("keeps the scheme it was given", () => {
    assert.equal(parseWebUrl("http://acme.com")?.protocol, "http:");
    assert.equal(parseWebUrl("acme.com")?.protocol, "https:");
  });
});

describe("pageKey", () => {
  it("ignores the scheme", () => {
    assert.equal(pageKey("http://www.acme.com/team/"), "acme.com/team");
    assert.equal(pageKey("https://acme.com/team#people"), "acme.com/team");
    assert.equal(pageKey("acme.com"), "acme.com/");
  });
});
