import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  fractionDigits,
  isDecimalText,
  isIsoTimestamp,
  isNumericText,
  jsonFromText,
  jsonText,
  significantDigits,
  valueText,
} from "./value-text";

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

describe("isDecimalText", () => {
  test("takes a decimal of any length, nothing else", () => {
    for (const text of ["42", "-1.5", "6.02e23", "9".repeat(101)]) {
      assert.equal(isDecimalText(text), true, text);
    }
    for (const text of ["", "-", "0x10", "NaN", "Infinity", " 1"]) {
      assert.equal(isDecimalText(text), false, text);
    }
  });
});

describe("fractionDigits", () => {
  test("counts the decimals a text writes, trailing zeros aside and its exponent applied", () => {
    const counts = {
      "-12.50": 1,
      "0.0015": 4,
      "1.25e1": 1,
      "1.5e-7": 8,
      "1.5e300": 0,
      "100": 0,
      "1e+21": 0,
    };
    for (const [text, digits] of Object.entries(counts)) {
      assert.equal(fractionDigits(text), digits, text);
    }
  });
});

describe("significantDigits", () => {
  test("counts the digits between the outer zeros, whatever the sign and the exponent", () => {
    const counts = { "+007": 1, "-12.50": 3, "0": 0, "0.0015": 2, "1.5e300": 2, "100": 1 };
    for (const [text, digits] of Object.entries(counts)) {
      assert.equal(significantDigits(text), digits, text);
    }
  });
});

describe("valueText", () => {
  test("turns any JSON value into text", () => {
    assert.equal(valueText(["a", 1, true]), "a, 1, true");
    assert.equal(valueText({ a: 1 }), '{"a":1}');
    assert.equal(valueText([{ a: 1 }, null]), '{"a":1}, ');
    assert.equal(valueText(null), "");
    assert.equal(valueText(false), "false");
  });
});

describe("jsonText and jsonFromText", () => {
  test("a JSON field's value is edited as JSON text, indented when asked", () => {
    assert.equal(jsonText({ plan: "pro", tags: ["a"] }), '{"plan":"pro","tags":["a"]}');
    assert.equal(jsonText({ plan: "pro" }, 2), '{\n  "plan": "pro"\n}');
    assert.equal(jsonText(null), "");
  });

  test("text reads back as its JSON: empty clears, text that isn't JSON is no value", () => {
    assert.deepEqual(jsonFromText(' {"plan": "team"} '), { plan: "team" });
    assert.equal(jsonFromText('"text"'), "text");
    assert.equal(jsonFromText("  "), null);
    assert.equal(jsonFromText("{plan: team"), undefined);
  });
});
