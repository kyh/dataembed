import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { crmObjectSchema, recordCount, toKeyColumns } from "./object-schema";

describe("recordCount", () => {
  test("counts records in the object's own words", () => {
    const companies = { labelPlural: "Companies", labelSingular: "Company" };
    assert.equal(recordCount(companies, 1), "1 company");
    assert.equal(recordCount(companies, 3), "3 companies");
  });
});

describe("an object's key", () => {
  test("is never empty: null is the only way to have none", () => {
    assert.equal(crmObjectSchema.shape.primaryKey.safeParse([]).success, false);
    assert.equal(crmObjectSchema.shape.primaryKey.safeParse(null).success, true);
    assert.equal(toKeyColumns([]), null);
    assert.deepEqual(toKeyColumns(["a", "b"]), ["a", "b"]);
  });
});
