import assert from "node:assert/strict";
import { test } from "node:test";

import { makeField } from "@repo/plugin-sdk/testing";

import { duplicateValuesOf } from "./record-context-menu";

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
