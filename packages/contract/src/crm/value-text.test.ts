import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isIsoTimestamp, isNumericText } from "./value-text";

describe("date and time validation", () => {
  test("isIsoTimestamp checks the date against the calendar, early years included", () => {
    // Years before 100 once failed: Date.UTC reads a two-digit year as 19xx.
    assert.equal(isIsoTimestamp("0050-01-01T00:00:00Z"), true);
    assert.equal(isIsoTimestamp("2024-02-29T00:00"), true);
    assert.equal(isIsoTimestamp("2023-02-29T00:00"), false);
    assert.equal(isIsoTimestamp("0000-01-01T00:00"), false);
  });

  test("isIsoTimestamp accepts ISO forms and the Postgres text form", () => {
    for (const text of [
      "2024-03-09",
      "2024-03-09T10:00",
      "2024-03-09T10:00:00Z",
      "2024-03-09T10:00:00.123456789+05:30",
      "2024-03-09 10:00:00+00",
      "2024-03-09T10:00:00-0800",
    ]) {
      assert.equal(isIsoTimestamp(text), true, text);
    }
    for (const text of [
      "2024-03-09T24:01",
      "2024-03-09T10:60",
      "2024-02-30T00:00",
      "now",
      "2024-03-09T10:00:00+16",
    ]) {
      assert.equal(isIsoTimestamp(text), false, text);
    }
  });
});

describe("isNumericText", () => {
  test("takes plain and exponent decimals, nothing else", () => {
    for (const text of ["42", "-1.5", "+.5", "1.", "6.02e23", "1E-3"]) {
      assert.equal(isNumericText(text), true, text);
    }
    for (const text of ["", "-", "1,000", "0x10", "NaN", "1e", " 1", "9".repeat(101)]) {
      assert.equal(isNumericText(text), false, text);
    }
  });
});
