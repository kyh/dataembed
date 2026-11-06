import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";

import { cellOptsOf } from "./attribute-types";

const attribute = (patch: Partial<Attribute>): Attribute => ({
  columnName: "c",
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  id: "00000000-0000-4000-8000-000000000001",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: "Field",
  objectId: "00000000-0000-4000-8000-000000000002",
  position: 0,
  slug: "field",
  sortable: true,
  sourceType: "text",
  storage: "column",
  type: "text",
  writable: { create: true, update: true },
  ...patch,
});

describe("grid cells per attribute type", () => {
  test("maps core types onto the grid's variants", () => {
    assert.deepEqual(cellOptsOf(attribute({ type: "email" })), { variant: "short-text" });
    assert.deepEqual(cellOptsOf(attribute({ type: "json" })), { variant: "long-text" });
    assert.deepEqual(cellOptsOf(attribute({ type: "timestamp" })), {
      variant: "date",
      withTime: true,
    });
    assert.deepEqual(cellOptsOf(attribute({ type: "date" })), { variant: "date" });
    assert.deepEqual(cellOptsOf(attribute({ config: { max: 10 }, type: "rating" })), {
      max: 10,
      min: 1,
      step: 1,
      variant: "number",
    });
    assert.deepEqual(cellOptsOf(attribute({ config: { currency: "EUR" }, type: "currency" })), {
      formatOptions: { currency: "EUR", style: "currency" },
      variant: "number",
    });
  });

  test("leaves references and plugin types to custom cells", () => {
    assert.equal(cellOptsOf(attribute({ type: "record_reference" })), null);
    assert.equal(cellOptsOf(attribute({ storage: "overlay", type: "ai-enrich/ai" })), null);
  });
});
