import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute } from "../testing/fixtures";
import { dedupeMode, findUrlAttribute, urlAttributeValue } from "./url-attribute";

describe("findUrlAttribute", () => {
  it("prefers a url attribute with a website-like slug", () => {
    const found = findUrlAttribute([
      makeAttribute({ position: 1, slug: "linkedin_url", type: "url" }),
      makeAttribute({ position: 2, slug: "website", type: "url" }),
    ]);
    assert.equal(found?.attribute.slug, "website");
    assert.equal(found?.format, "url");
  });

  it("falls back to the first url attribute, then a text website/domain attribute", () => {
    assert.equal(
      findUrlAttribute([
        makeAttribute({ position: 3, slug: "twitter", type: "url" }),
        makeAttribute({ position: 1, slug: "linkedin", type: "url" }),
      ])?.attribute.slug,
      "linkedin",
    );
    const domain = findUrlAttribute([makeAttribute({ slug: "domain" })]);
    assert.equal(domain?.attribute.slug, "domain");
    assert.equal(domain?.format, "domain");
  });

  it("ignores unrelated text and read-only attributes", () => {
    assert.equal(findUrlAttribute([makeAttribute({ slug: "notes" })]), null);
    assert.equal(
      findUrlAttribute([makeAttribute({ isReadOnly: true, slug: "website", type: "url" })]),
      null,
    );
  });
});

describe("urlAttributeValue", () => {
  it("stores the normalized URL, or the host for domains", () => {
    const website = { attribute: makeAttribute({ slug: "website" }), format: "url" } as const;
    const domain = { attribute: makeAttribute({ slug: "domain" }), format: "domain" } as const;
    assert.equal(
      urlAttributeValue(website, "https://www.acme.com/about/#x"),
      "https://acme.com/about",
    );
    assert.equal(urlAttributeValue(domain, "https://www.acme.com/about"), "acme.com");
    assert.equal(dedupeMode(domain), "site");
    assert.equal(dedupeMode(website), "page");
    assert.equal(dedupeMode(null), "page");
  });
});
