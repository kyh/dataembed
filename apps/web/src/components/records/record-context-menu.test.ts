import assert from "node:assert/strict";
import { test } from "node:test";

import { makeAttribute } from "@repo/plugin-sdk/testing";

import { duplicateValuesOf } from "./record-context-menu";

test("a duplicate keeps every value a create takes, its key's and generated ones left out", () => {
  const attributes = [
    makeAttribute({ isPrimaryKey: true, slug: "id" }),
    makeAttribute({ slug: "name" }),
    makeAttribute({ isHidden: true, slug: "notes" }),
    makeAttribute({ slug: "total", writable: { create: false, update: false } }),
    makeAttribute({ drift: "missing", slug: "gone" }),
    makeAttribute({ slug: "empty" }),
  ];

  const values = duplicateValuesOf(attributes, {
    id: "7",
    values: {
      "attr-empty": null,
      "attr-gone": "x",
      "attr-id": 7,
      "attr-name": "Acme",
      "attr-notes": { k: 1 },
      "attr-total": 12,
    },
  });

  assert.deepEqual(values, { "attr-name": "Acme", "attr-notes": { k: 1 } });
});
