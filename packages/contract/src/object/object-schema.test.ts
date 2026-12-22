import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  allowedWritesOf,
  dataObjectSchema,
  deleteRecordsPrompt,
  recordCount,
  recordsChanged,
  toKeyColumns,
} from "./object-schema.ts";

const companies = { labelPlural: "Companies", labelSingular: "Company" };

describe("recordCount", () => {
  test("counts records in the object's own words", () => {
    assert.equal(recordCount(companies, 1), "1 company");
    assert.equal(recordCount(companies, 3), "3 companies");
    assert.equal(recordCount(companies, 1200), "1,200 companies");
  });

  test("words a write the same for one record or several", () => {
    assert.equal(recordsChanged(companies, 1, "updated"), "Company updated");
    assert.equal(recordsChanged(companies, 3, "deleted"), "3 companies deleted");
    assert.equal(deleteRecordsPrompt(companies, 1).title, "Delete this company?");
    assert.equal(deleteRecordsPrompt(companies, 3).title, "Delete 3 companies?");
  });
});

describe("allowedWritesOf", () => {
  test("tells each record write by the key its access has", () => {
    const refused = { allowed: false, message: "No", reason: "not_permitted" } as const;

    assert.deepEqual(
      allowedWritesOf({ create: { allowed: true }, delete: refused, update: refused }),
      { create: true, delete: false, update: false },
    );
    assert.deepEqual(
      allowedWritesOf({ create: refused, delete: { allowed: true }, update: { allowed: true } }),
      { create: false, delete: true, update: true },
    );
  });
});

describe("an object's key", () => {
  test("is never empty: null is the only way to have none", () => {
    assert.equal(dataObjectSchema.shape.keyColumns.safeParse([]).success, false);
    assert.equal(dataObjectSchema.shape.keyColumns.safeParse(null).success, true);
    assert.equal(toKeyColumns([]), null);
    assert.deepEqual(toKeyColumns(["a", "b"]), ["a", "b"]);
  });
});
