import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { objectsOptions } from "./manifest.ts";
import { visibleObjects, withObjectShown } from "./visible-objects.ts";

const listed = (slug: string) => ({ hidden: false, missing: false, slug });
const OBJECTS = [listed("companies"), listed("people"), listed("deals")];

const slugs = (objects: readonly { slug: string }[]) => objects.map((object) => object.slug);

describe("sidebar objects", () => {
  test("lists every object, in order, when none is hidden", () => {
    assert.deepEqual(slugs(visibleObjects(OBJECTS, [])), ["companies", "people", "deals"]);
    assert.deepEqual(objectsOptions.parse({}), { hidden: [] });
  });

  test("leaves out the hidden ones by slug, keeping the order", () => {
    assert.deepEqual(slugs(visibleObjects(OBJECTS, ["people"])), ["companies", "deals"]);
    assert.deepEqual(slugs(visibleObjects(OBJECTS, ["deals", "companies"])), ["people"]);
  });

  test("ignores a slug no object has", () => {
    assert.deepEqual(slugs(visibleObjects(OBJECTS, ["invoices", "deals"])), [
      "companies",
      "people",
    ]);
  });

  test("never lists a table an admin hid, or one gone from its database", () => {
    const objects = [
      listed("companies"),
      { ...listed("payroll"), hidden: true },
      { ...listed("legacy"), missing: true },
    ];

    assert.deepEqual(slugs(visibleObjects(objects, [])), ["companies"]);
  });

  test("showing or leaving out one object keeps the others' choices", () => {
    assert.deepEqual(withObjectShown(["invoices"], "deals", false), ["invoices", "deals"]);
    assert.deepEqual(withObjectShown(["invoices", "deals"], "deals", true), ["invoices"]);
    assert.deepEqual(withObjectShown(["deals"], "deals", false), ["deals"]);
    assert.deepEqual(withObjectShown([], "deals", true), []);
  });

  test("options name objects by slug", () => {
    assert.equal(objectsOptions.safeParse({ hidden: ["Deals"] }).success, false);
    assert.equal(objectsOptions.safeParse({ hidden: ["deals"] }).success, true);
  });
});
