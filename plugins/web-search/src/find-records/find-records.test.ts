import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { nameFromTitle, writableLabelAttribute } from "./extract";
import { cleanQueries, fallbackPlan } from "./plan";

describe("cleanQueries", () => {
  it("trims, collapses whitespace, dedupes case-insensitively and caps", () => {
    assert.deepEqual(
      cleanQueries(["  fintech  Berlin ", "Fintech berlin", "", "payments startups", "c"], 2),
      ["fintech Berlin", "payments startups"],
    );
  });

  it("falls back to the request as the only query", () => {
    assert.deepEqual(fallbackPlan("  AI startups "), {
      fieldSlugs: null,
      queries: ["AI startups"],
    });
  });
});

describe("nameFromTitle", () => {
  it("keeps the leading name of a page title", () => {
    assert.equal(nameFromTitle("Acme — Widgets for everyone | Home"), "Acme");
    assert.equal(nameFromTitle("Acme Corp: About us"), "Acme Corp");
    assert.equal(nameFromTitle("Hyphen-ated Labs"), "Hyphen-ated Labs");
  });
});

describe("writableLabelAttribute", () => {
  const name = makeAttribute({ slug: "name" });

  it("returns the object's text label attribute", () => {
    assert.equal(writableLabelAttribute(makeObject(), [name], null)?.id, name.id);
  });

  it("skips read-only, non-text and URL label attributes", () => {
    const object = makeObject();
    assert.equal(writableLabelAttribute(object, [{ ...name, isReadOnly: true }], null), null);
    assert.equal(writableLabelAttribute(object, [{ ...name, type: "number" }], null), null);
    assert.equal(writableLabelAttribute(object, [name], { attribute: name, format: "url" }), null);
    assert.equal(
      writableLabelAttribute(makeObject({ labelAttributeId: null }), [name], null),
      null,
    );
  });
});
