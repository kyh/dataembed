import assert from "node:assert/strict";
import { test } from "node:test";

import { makeField } from "@repo/contract/field/field.fixture";

import { queueFieldsOf, queueIndexOf, queueStep, queueTextOf } from "./queue.ts";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

test("a queue opens on its first record, and an empty one on none", () => {
  assert.equal(queueIndexOf(rows("a", "b"), null), 0);
  assert.equal(queueIndexOf([], null), -1);
  assert.equal(queueIndexOf([], { id: "a", index: 0 }), -1);
});

test("the record picked is followed when the order changes", () => {
  assert.equal(queueIndexOf(rows("c", "a", "b"), { id: "b", index: 1 }), 2);
});

test("a record that left shows what took its place, or the last when it was last", () => {
  assert.equal(queueIndexOf(rows("a", "c"), { id: "b", index: 1 }), 1);
  assert.equal(queueIndexOf(rows("a", "b"), { id: "c", index: 2 }), 1);
});

test("a step stops at either end", () => {
  const records = rows("a", "b");
  assert.deepEqual(queueStep(records, 0, 1), { id: "b", index: 1 });
  assert.deepEqual(queueStep(records, 1, 1), { id: "b", index: 1 });
  assert.deepEqual(queueStep(records, 0, -1), { id: "a", index: 0 });
  assert.equal(queueStep([], -1, 1), null);
});

test("a record shows the view's columns in their order, then the rest, without what shows elsewhere", () => {
  const fields = [
    makeField({ isPrimaryKey: true, slug: "id" }),
    makeField({ slug: "name" }),
    makeField({ slug: "status" }),
    makeField({ slug: "street" }),
    makeField({ hidden: true, slug: "secret" }),
    makeField({ slug: "opened" }),
    makeField({ slug: "agency" }),
  ];

  const columns = [
    { field: "field-opened", hidden: false },
    { field: "field-street", hidden: false },
    { field: "field-agency", hidden: true },
  ];

  assert.deepEqual(
    queueFieldsOf({ columns }, fields, new Set(["field-name", "field-status"])).map(
      ({ slug }) => slug,
    ),
    ["opened", "street"],
  );
});

test("the list shortens a time to its day where the viewer is, and names a reference", () => {
  const context = {
    format: () => "formatted",
    labels: { companies: { "161": "Haptych" } },
    timeZone: "America/New_York",
  };

  const opened = makeField({ filterVariant: "date", slug: "opened", type: "timestamp" });

  const company = makeField({
    config: {
      reference: { columns: ["company_id"], targetColumns: ["id"], targetObjectId: "companies" },
    },
    slug: "company",
    type: "record_reference",
  });

  assert.equal(queueTextOf(opened, "2026-10-28T02:00:00Z", context), "Oct 27, 2026");
  assert.equal(queueTextOf(opened, null, context), "formatted");
  assert.equal(queueTextOf(company, 161, context), "Haptych");
  assert.equal(queueTextOf(company, null, context), "");
  assert.equal(queueTextOf(makeField({ slug: "street" }), "Main", context), "formatted");
});
