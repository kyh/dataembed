import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

import {
  canEditAttribute,
  cellOptsOf,
  filterVariantOf,
  isSortable,
  recordHref,
} from "./attribute-types";

const attribute = (patch: Partial<Attribute>): Attribute => ({
  columnName: "c",
  config: {},
  description: null,
  drift: "ok",
  id: "00000000-0000-4000-8000-000000000001",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: "Field",
  objectId: "00000000-0000-4000-8000-000000000002",
  pgType: null,
  position: 0,
  slug: "field",
  storage: "column",
  type: "text",
  ...patch,
});

const object = (patch: Partial<CrmObject> = {}): CrmObject => ({
  approxRows: null,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "00000000-0000-4000-8000-000000000003",
  description: null,
  icon: "box",
  id: "00000000-0000-4000-8000-000000000002",
  labelAttributeId: null,
  labelPlural: "Things",
  labelSingular: "Thing",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "things",
  sourceSchema: "ws",
  sourceTable: "things",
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

  test("filters plugin values as text and sorts only real columns", () => {
    assert.equal(filterVariantOf(attribute({ type: "ai-enrich/ai" })), "text");
    assert.equal(filterVariantOf(attribute({ type: "multi_select" })), "multiSelect");
    assert.equal(isSortable(attribute({ type: "number" })), true);
    assert.equal(isSortable(attribute({ storage: "overlay", type: "number" })), false);
    assert.equal(isSortable(attribute({ type: "record_reference" })), false);
  });
});

describe("canEditAttribute", () => {
  test("follows the object's write access for columns", () => {
    assert.equal(canEditAttribute(attribute({}), object()), true);
    assert.equal(canEditAttribute(attribute({}), object({ canUpdate: false })), false);
  });

  test("keeps overlay values writable on read-only sources", () => {
    const overlay = attribute({ storage: "overlay" });
    assert.equal(canEditAttribute(overlay, object({ canUpdate: false })), true);
    assert.equal(canEditAttribute(overlay, object({ primaryKey: null })), false);
  });

  test("never edits keys, system, read-only, missing or JSON fields", () => {
    for (const patch of [
      { isPrimaryKey: true },
      { isSystem: true },
      { isReadOnly: true },
      { drift: "missing" as const },
      { type: "json" },
    ]) {
      assert.equal(canEditAttribute(attribute(patch), object()), false, JSON.stringify(patch));
    }
  });
});

test("record links escape composite ids", () => {
  assert.equal(recordHref("orders", '["a","b"]'), "/objects/orders/%5B%22a%22%2C%22b%22%5D");
});
