import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { makeContext, makeRecordStore } from "../testing/context";
import type { UrlAttribute } from "./url-attribute";
import { dedupeMode, findUrlAttribute, isUrlStored, urlAttributeValue } from "./url-attribute";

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
      findUrlAttribute([
        makeAttribute({
          isReadOnly: true,
          slug: "website",
          type: "url",
          writable: { create: false, update: false },
        }),
      ]),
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

/** Records storing `urls` in `attribute`. */
const stored = (attribute: Attribute, urls: string[]): RecordRow[] =>
  urls.map((url, index) => ({ cells: {}, id: String(index), values: { [attribute.id]: url } }));

const isStored = (target: UrlAttribute, rows: RecordRow[], url: string) =>
  isUrlStored({
    ctx: makeContext({ records: makeRecordStore(rows).records }),
    object: makeObject(),
    target,
    url,
  });

describe("isUrlStored", () => {
  const linkedin = makeAttribute({ slug: "linkedin", type: "url" });
  const website = makeAttribute({ slug: "website", type: "url" });
  const domain = makeAttribute({ slug: "domain" });

  it("finds a page among more than a page of records on the same host", async () => {
    const target = { attribute: linkedin, format: "url" } as const;
    const rows = stored(linkedin, [
      ...Array.from({ length: 120 }, (_, index) => `https://linkedin.com/in/jane-${index}`),
      "https://www.linkedin.com/in/jane/?utm_source=share",
    ]);
    assert.equal(await isStored(target, rows, "https://linkedin.com/in/jane"), true);
    assert.equal(await isStored(target, rows, "https://linkedin.com/in/john"), false);
  });

  it("matches a site stored without a scheme or trailing slash, and only that site", async () => {
    const page = { attribute: website, format: "url" } as const;
    assert.equal(
      await isStored(page, stored(website, ["acme.com"]), "https://www.acme.com/"),
      true,
    );
    const site = { attribute: domain, format: "domain" } as const;
    const domains = stored(domain, ["notacme.com", "acme.com.au"]);
    assert.equal(await isStored(site, domains, "https://acme.com/about"), false);
    assert.equal(
      await isStored(site, stored(domain, ["Acme.com"]), "https://acme.com/about"),
      true,
    );
  });
});
