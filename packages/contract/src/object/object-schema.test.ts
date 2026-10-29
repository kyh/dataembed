import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { recordCount } from "./object-schema";

describe("recordCount", () => {
  test("counts records in the object's own words", () => {
    const companies = { labelPlural: "Companies", labelSingular: "Company" };
    assert.equal(recordCount(companies, 1), "1 company");
    assert.equal(recordCount(companies, 3), "3 companies");
  });
});
