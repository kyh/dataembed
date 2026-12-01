import assert from "node:assert/strict";
import { test } from "node:test";

import type { Field } from "@repo/contract/field/field-schema";
import { makeField } from "@repo/plugin-sdk/testing";

import { duplicateValuesOf, peekText, recordDocument } from "./record-values.ts";

const field = (id: string, slug: string) => ({ id, slug }) satisfies Pick<Field, "id" | "slug">;

test("a peek shows a json value laid out, and any other whole", () => {
  assert.equal(
    peekText({ type: "json" }, { address: { city: "Berlin" } }),
    '{\n  "address": {\n    "city": "Berlin"\n  }\n}',
  );
  assert.equal(peekText({ type: "multi_select" }, ["a", "b"]), '[\n  "a",\n  "b"\n]');
  assert.equal(peekText({ type: "long_text" }, "x".repeat(5000)), "x".repeat(5000));
  assert.equal(peekText({ type: "text" }, null), "");
});

test("a document names each field by slug, an empty one as null", () => {
  assert.deepEqual(
    recordDocument({ id: "1", values: { a: "Acme", c: { tier: "gold" } } }, [
      field("a", "name"),
      field("b", "email"),
      field("c", "profile"),
    ]),
    { email: null, name: "Acme", profile: { tier: "gold" } },
  );
});

test("a duplicate keeps every value a create takes, its key's and generated ones left out", () => {
  const fields = [
    makeField({ isPrimaryKey: true, slug: "id" }),
    makeField({ slug: "name" }),
    makeField({ hidden: true, slug: "notes" }),
    makeField({ slug: "total", writable: { create: false, update: false } }),
    makeField({ missing: true, slug: "gone" }),
    makeField({ slug: "empty" }),
  ];

  const values = duplicateValuesOf(fields, {
    id: "7",
    values: {
      "field-empty": null,
      "field-gone": "x",
      "field-id": 7,
      "field-name": "Acme",
      "field-notes": { k: 1 },
      "field-total": 12,
    },
  });

  assert.deepEqual(values, { "field-name": "Acme", "field-notes": { k: 1 } });
});
