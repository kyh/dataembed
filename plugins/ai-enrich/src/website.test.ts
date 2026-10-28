import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute } from "./testing/fixtures";
import { findWebsiteAttribute, websiteUrl } from "./website";

describe("findWebsiteAttribute", () => {
  it("finds the website attribute by type, then slug", () => {
    assert.equal(
      findWebsiteAttribute([
        makeAttribute({ position: 1, slug: "linkedin", type: "url" }),
        makeAttribute({ position: 2, slug: "website", type: "url" }),
      ])?.slug,
      "website",
    );
    assert.equal(findWebsiteAttribute([makeAttribute({ slug: "domain" })])?.slug, "domain");
    assert.equal(findWebsiteAttribute([makeAttribute({ slug: "name" })]), null);
  });
});

describe("websiteUrl", () => {
  it("turns stored values into fetchable URLs", () => {
    assert.equal(websiteUrl("acme.com"), "https://acme.com/");
    assert.equal(websiteUrl(" http://acme.com/about "), "http://acme.com/about");
    assert.equal(websiteUrl("mailto:hi@acme.com"), null);
    assert.equal(websiteUrl(""), null);
  });
});
