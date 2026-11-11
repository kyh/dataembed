import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonObject, JsonValue } from "./value-schema";
import {
  canonicalJson,
  isDecimalText,
  isIsoTimestamp,
  isNumericText,
  isSameDecimal,
  isUrlOrDomain,
  jsonFromText,
  jsonText,
  parseDecimal,
  sameJson,
  significantDigits,
  valueText,
  webLink,
} from "./value-text";

/** An object with its keys in the order given: the linter sorts an object literal's. */
const inOrder = (...entries: [string, JsonValue][]): JsonObject => Object.fromEntries(entries);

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

describe("significantDigits", () => {
  test("counts the digits between the outer zeros, whatever the sign and the exponent", () => {
    const counts = { "+007": 1, "-12.50": 3, "0": 0, "0.0015": 2, "1.5e300": 2, "100": 1 };
    for (const [text, digits] of Object.entries(counts)) {
      assert.equal(significantDigits(text), digits, text);
    }
  });

  test("takes time in line with a run of zeros that doesn't reach the end", () => {
    const started = performance.now();
    assert.equal(significantDigits(`1${"0".repeat(64_000)}1`), 64_002);
    assert.ok(performance.now() - started < 500, "a quadratic scan takes seconds here");
  });
});

describe("parseDecimal", () => {
  test("reads the value a text writes, however it's written", () => {
    const value = { digits: "15", negative: false, point: 1 };
    for (const text of ["1.5", "1.50", "+1.5", "01.5", "15e-1", "0.15e1", "1.5e0", ".15E+1"]) {
      assert.deepEqual(parseDecimal(text), value, text);
    }
    assert.deepEqual(parseDecimal("-1500"), { digits: "15", negative: true, point: 4 });
    assert.deepEqual(parseDecimal("0.0015"), { digits: "15", negative: false, point: -2 });
    assert.deepEqual(parseDecimal("1.5e-7"), { digits: "15", negative: false, point: -6 });
  });

  test("reads zero as one value, whatever its sign and exponent", () => {
    for (const text of ["0", "-0", "0.00", "0e999999999", "-.0e-5"]) {
      assert.deepEqual(parseDecimal(text), { digits: "", negative: false, point: 0 }, text);
    }
  });

  test("reads every digit a numeric stores", () => {
    const widest = "9".repeat(131_072);
    assert.deepEqual(parseDecimal(widest), { digits: widest, negative: false, point: 131_072 });
    assert.deepEqual(parseDecimal(`0.${"0".repeat(16_382)}1`), {
      digits: "1",
      negative: false,
      point: -16_382,
    });
  });

  test("reads nothing from what isn't a decimal, or whose point is past any stored number's", () => {
    for (const text of ["", "abc", "Infinity", "NaN", "0x10", "1e131073", "1e-131074"]) {
      assert.equal(parseDecimal(text), null, text);
    }
  });
});

describe("isSameDecimal", () => {
  test("sees one number however each text writes it", () => {
    assert.equal(isSameDecimal("1.50", "1.5"), true);
    assert.equal(isSameDecimal("1e+21", "1000000000000000000000"), true);
    assert.equal(isSameDecimal("1.2345678901234566e-7", "0.00000012345678901234566"), true);
    assert.equal(isSameDecimal("-0", "0.0"), true);
  });

  test("sees two numbers a digit apart, past what a double holds", () => {
    assert.equal(isSameDecimal("9007199254740993", "9007199254740992"), false);
    assert.equal(isSameDecimal("1e-400", "0"), false);
    assert.equal(isSameDecimal("1.5", "-1.5"), false);
    assert.equal(isSameDecimal("15", "1.5"), false);
  });

  test("compares what it can't read as text", () => {
    assert.equal(isSameDecimal("1e999999999", "1e999999999"), true);
    assert.equal(isSameDecimal("1e999999999", "2e999999999"), false);
    assert.equal(isSameDecimal("1e400", "Infinity"), false);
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

describe("canonicalJson", () => {
  test("is the same for objects that differ only in key order, at any depth", () => {
    assert.equal(
      canonicalJson(
        inOrder(["b", inOrder(["d", null], ["c", true])], ["a", [inOrder(["y", 1], ["x", 2])]]),
      ),
      canonicalJson(
        inOrder(["a", [inOrder(["x", 2], ["y", 1])]], ["b", inOrder(["c", true], ["d", null])]),
      ),
    );
    assert.equal(canonicalJson(inOrder(["b", 1], ["a", 2])), '{"a":2,"b":1}');
  });

  test("keeps array order, and orders keys by code unit", () => {
    assert.notEqual(canonicalJson([1, 2]), canonicalJson([2, 1]));
    assert.equal(
      canonicalJson(inOrder(["b", 1], ["a", 1], ["B", 1], ["\u0000a", 1])),
      '{"\\u0000a":1,"B":1,"a":1,"b":1}',
    );
  });
});

describe("sameJson", () => {
  test("ignores key order, keeps array order, and tells absent from null", () => {
    assert.ok(sameJson(inOrder(["b", 1], ["a", [1, 2]]), inOrder(["a", [1, 2]], ["b", 1])));
    assert.ok(!sameJson([1, 2], [2, 1]));
    assert.ok(!sameJson("1", 1));
    assert.ok(!sameJson(undefined, null));
  });
});

describe("isUrlOrDomain", () => {
  test("takes an http(s) URL or a dotted host with an optional path", () => {
    for (const text of ["acme.com", "acme.com/pricing", "https://acme.com?a=1", "a.b.co:8080"]) {
      assert.ok(isUrlOrDomain(text), text);
    }
  });

  test("refuses a dotless host, spaces and placeholders", () => {
    for (const text of ["N/A", "-", "TBD", "{}", "localhost:3000", "http://localhost", "a b.co"]) {
      assert.ok(!isUrlOrDomain(text), text);
    }
  });
});

describe("webLink", () => {
  test("opens http(s) only, reading a bare domain as https", () => {
    assert.deepEqual(webLink(" acme.com/about "), { href: "https://acme.com/about", kind: "link" });
    assert.deepEqual(webLink("acme.com:8080"), { href: "https://acme.com:8080", kind: "link" });
    assert.deepEqual(webLink("HTTP://localhost:3000"), {
      href: "HTTP://localhost:3000",
      kind: "link",
    });
  });

  test("blocks other schemes; text that isn't link-shaped, blank or not, is no link", () => {
    for (const text of [
      ["javascript", "alert(1)"].join(":"),
      "mailto:a@b.co",
      "data:text/html,hi",
      "ftp://acme.com",
    ]) {
      assert.deepEqual(webLink(text), { kind: "blocked" }, text);
    }
    for (const text of [
      "  ",
      "not a url",
      "Acme website",
      "TBD: ask Sam",
      "Website: acme.com",
      "N/A",
      "acme",
      "localhost:3000",
    ]) {
      assert.equal(webLink(text), null, text);
    }
  });
});
