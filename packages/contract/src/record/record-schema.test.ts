import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { newOptionColor } from "../crm/attribute-schema";
import { recordCount } from "../object/object-schema";
import { isKnownTimeZone, listRecordsInput, recordHref } from "./record-schema";

describe("recordHref", () => {
  test("is the record's page, its id escaped", () => {
    assert.equal(recordHref("people", "42"), "/objects/people/42");
    assert.equal(recordHref("orders", '["a","b"]'), "/objects/orders/%5B%22a%22%2C%22b%22%5D");
  });
});

describe("isKnownTimeZone", () => {
  test("knows IANA zones and refuses the rest", () => {
    assert.equal(isKnownTimeZone("Europe/Berlin"), true);
    assert.equal(isKnownTimeZone("UTC"), true);
    assert.equal(isKnownTimeZone("Mars/Olympus_Mons"), false);
    assert.equal(isKnownTimeZone(""), false);
  });

  test("a list's time zone is checked by it", () => {
    assert.equal(
      listRecordsInput.safeParse({ object: "people", timeZone: "Asia/Tokyo" }).success,
      true,
    );
    assert.equal(
      listRecordsInput.safeParse({ object: "people", timeZone: "Nowhere" }).success,
      false,
    );
  });
});

describe("recordCount", () => {
  test("counts records in the object's own words", () => {
    const companies = { labelPlural: "Companies", labelSingular: "Company" };
    assert.equal(recordCount(companies, 1), "1 company");
    assert.equal(recordCount(companies, 3), "3 companies");
  });
});

describe("newOptionColor", () => {
  test("new options take the most distinct colors first, then cycle", () => {
    assert.deepEqual(
      [0, 1, 2, 9, 10].map((index) => newOptionColor(index)),
      ["blue", "green", "amber", "gray", "blue"],
    );
  });
});
