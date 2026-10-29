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

  it("skips label attributes a new record can't set, non-text and URL ones", () => {
    const object = makeObject();
    // What the server reports for a read-only label column, and for one gone from the table.
    for (const patch of [{ isReadOnly: true }, { drift: "missing" as const }]) {
      const unwritable = { ...name, ...patch, writable: { create: false, update: false } };
      assert.equal(writableLabelAttribute(object, [unwritable], null), null);
    }
    assert.equal(writableLabelAttribute(object, [{ ...name, type: "number" }], null), null);
    assert.equal(writableLabelAttribute(object, [name], { attribute: name, format: "url" }), null);
    assert.equal(
      writableLabelAttribute(makeObject({ labelAttributeId: null }), [name], null),
      null,
    );
  });
});
