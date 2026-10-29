import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { makeAttribute } from "@repo/plugin-sdk/testing";

import type { ExtractField } from "./fields";
import {
  buildExtractionSchema,
  coerceFieldValue,
  extractableFields,
  toRecordValues,
} from "./fields";

const field = (type: ExtractField["type"], options: string[] = []): ExtractField => ({
  attribute: makeAttribute({
    config: { options: options.map((value) => ({ color: "gray", label: value, value })) },
    slug: type,
    type,
  }),
  options,
  type,
});

describe("extractableFields", () => {
  it("keeps writable core text-ish attributes", () => {
    // What the server reports for a read-only, system or missing column: no write sets it.
    const unwritable = { writable: { create: false, update: false } };
    const fields = extractableFields([
      makeAttribute({ slug: "name" }),
      makeAttribute({ slug: "employees", type: "number" }),
      makeAttribute({ isPrimaryKey: true, slug: "id" }),
      makeAttribute({ isReadOnly: true, slug: "computed", ...unwritable }),
      makeAttribute({ isSystem: true, slug: "created_at", type: "timestamp", ...unwritable }),
      makeAttribute({ isHidden: true, slug: "secret" }),
      makeAttribute({ isArray: true, slug: "tags" }),
      makeAttribute({ drift: "missing", slug: "gone", ...unwritable }),
      makeAttribute({ slug: "score", type: "ai-enrich/ai" }),
      makeAttribute({ slug: "owner", type: "record_reference" }),
      makeAttribute({ slug: "stage", type: "select" }),
    ]);
    assert.deepEqual(
      fields.map((entry) => [entry.attribute.slug, entry.type]),
      [
        ["name", "text"],
        ["employees", "number"],
      ],
    );
  });

  it("lists select option values", () => {
    const [stage] = extractableFields([
      makeAttribute({
        config: { options: [{ color: "blue", label: "Seed", value: "seed" }] },
        slug: "stage",
        type: "select",
      }),
    ]);
    assert.deepEqual(stage?.options, ["seed"]);
  });
});

describe("coerceFieldValue", () => {
  it("trims text and drops empty strings", () => {
    assert.equal(coerceFieldValue(field("text"), "  Acme  "), "Acme");
    assert.equal(coerceFieldValue(field("text"), "   "), null);
    assert.equal(coerceFieldValue(field("text"), 42), null);
  });

  it("parses numbers, including formatted strings, and nothing from blank text", () => {
    assert.equal(coerceFieldValue(field("number"), 12.5), 12.5);
    assert.equal(coerceFieldValue(field("currency"), "1,200,000"), 1_200_000);
    assert.equal(coerceFieldValue(field("number"), "about ten"), null);
    assert.equal(coerceFieldValue(field("number"), ""), null);
    assert.equal(coerceFieldValue(field("currency"), "   "), null);
  });

  it("validates emails, phones and URLs", () => {
    assert.equal(coerceFieldValue(field("email"), " Hi@Acme.com "), "hi@acme.com");
    assert.equal(coerceFieldValue(field("email"), "not an email"), null);
    assert.equal(coerceFieldValue(field("phone"), "+1 (415) 555-0100"), "+1 (415) 555-0100");
    assert.equal(coerceFieldValue(field("phone"), "call us"), null);
    assert.equal(coerceFieldValue(field("url"), "acme.com/about"), "https://acme.com/about");
    assert.equal(coerceFieldValue(field("url"), "mailto:x@acme.com"), null);
  });

  it("accepts only real ISO dates, a timestamp as its day", () => {
    assert.equal(coerceFieldValue(field("date"), "2021-03-04"), "2021-03-04");
    assert.equal(coerceFieldValue(field("date"), "2021-03-04T09:30:00Z"), "2021-03-04");
    assert.equal(coerceFieldValue(field("date"), "2021-02-30"), null);
    assert.equal(coerceFieldValue(field("date"), "March 2021"), null);
  });

  it("maps select answers onto option values, case-insensitively", () => {
    const stage = field("select", ["seed", "series_a"]);
    assert.equal(coerceFieldValue(stage, "SEED"), "seed");
    assert.equal(coerceFieldValue(stage, "series_b"), null);
  });

  it("reads booleans and yes/no", () => {
    assert.equal(coerceFieldValue(field("checkbox"), true), true);
    assert.equal(coerceFieldValue(field("checkbox"), "Yes"), true);
    assert.equal(coerceFieldValue(field("checkbox"), "no"), false);
    assert.equal(coerceFieldValue(field("checkbox"), "maybe"), null);
  });
});

describe("toRecordValues", () => {
  it("keys coerced non-null values by attribute id", () => {
    const fields = [field("text"), field("number"), field("email")];
    assert.deepEqual(toRecordValues(fields, { email: "bad", number: "7", text: "Acme" }), {
      "attr-number": 7,
      "attr-text": "Acme",
    });
  });
});

describe("buildExtractionSchema", () => {
  it("requires every field, nullable, keyed by slug", () => {
    const schema = buildExtractionSchema(
      [field("text"), field("select", ["seed"]), field("checkbox")],
      "Company",
    );
    const parsed = schema.parse({
      isMatch: true,
      name: "Acme",
      values: { checkbox: null, select: "seed", text: "Widgets" },
    });
    assert.equal(parsed.values.select, "seed");
    assert.equal(
      schema.safeParse({ isMatch: true, name: null, values: { checkbox: null, text: null } })
        .success,
      false,
    );
    assert.equal(
      schema.safeParse({
        isMatch: true,
        name: null,
        values: { checkbox: null, select: "series_z", text: null },
      }).success,
      false,
    );
  });
});
