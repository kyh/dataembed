import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isUuid } from "./ref-schema";
import { isCalendarDate, isJsonObject, isText } from "./value-schema";

describe("isCalendarDate", () => {
  test("takes a YYYY-MM-DD day that exists", () => {
    assert.equal(isCalendarDate("2024-02-29"), true, "a leap day");
    assert.equal(isCalendarDate("2000-02-29"), true, "a leap year divisible by 400");
    assert.equal(isCalendarDate("2023-02-29"), false);
    assert.equal(isCalendarDate("1900-02-29"), false, "not a leap year: divisible by 100");
    assert.equal(isCalendarDate("2024-13-01"), false);
    assert.equal(isCalendarDate("2024-04-31"), false);
  });

  test("takes years before 100 as written", () => {
    // `Date.UTC(50, 0, 1)` is 1950: a check built on it refused this day.
    assert.equal(isCalendarDate("0050-01-01"), true);
    assert.equal(isCalendarDate("0001-01-01"), true);
    assert.equal(isCalendarDate("0000-01-01"), false, "there is no year 0");
  });

  test("takes only the date itself", () => {
    assert.equal(isCalendarDate("2024-1-01"), false);
    assert.equal(isCalendarDate(" 2024-01-01"), false);
    assert.equal(isCalendarDate("2024-01-01T00:00:00Z"), false);
    assert.equal(isCalendarDate("31/01/2025"), false);
  });
});

describe("JSON predicates", () => {
  test("isJsonObject is an object, not an array or null", () => {
    assert.equal(isJsonObject({ a: 1 }), true);
    assert.equal(isJsonObject([]), false);
    assert.equal(isJsonObject(null), false);
    assert.equal(isJsonObject("{}"), false);
  });

  test("isText is a string", () => {
    assert.equal(isText(""), true);
    assert.equal(isText(1), false);
  });
});

describe("isUuid", () => {
  test("tells an id from a slug or a name", () => {
    assert.equal(isUuid("00000000-0000-4000-8000-000000000001"), true);
    assert.equal(isUuid("people"), false);
    assert.equal(isUuid("Production CRM"), false);
  });
});
