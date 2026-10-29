import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ColumnBinding, ColumnKind } from "../adapter";
import {
  isIsoTimestamp,
  numberFromText,
  timestampFromText,
  valueFromText,
  valueToParam,
} from "./normalize";

const column = (kind: ColumnKind, cast: string, isArray = false): ColumnBinding => ({
  cast,
  column: "c",
  isArray,
  kind,
});

/** A validation error naming the column `c`. */
const VALIDATION_ERROR = { code: "validation", column: "c", name: "DataSourceError" };

describe("reading values", () => {
  test("numbers become numbers only when exact", () => {
    assert.equal(numberFromText("42", "int4"), 42);
    assert.equal(numberFromText("-9007199254740991", "int8"), -9_007_199_254_740_991);
    assert.equal(numberFromText("9007199254740993", "int8"), "9007199254740993");
    assert.equal(numberFromText("1234.50", "numeric"), 1234.5);
    assert.equal(numberFromText("0.000123", "numeric"), 0.000123);
    assert.equal(numberFromText("12345678901234567.89", "numeric"), "12345678901234567.89");
    assert.equal(numberFromText("NaN", "numeric"), "NaN");
    assert.equal(numberFromText("0.1", "float8"), 0.1);
    assert.equal(numberFromText("1e+300", "float8"), 1e300);
    assert.equal(numberFromText("Infinity", "float8"), "Infinity");
  });

  test("timestamps become ISO 8601", () => {
    assert.equal(timestampFromText("2024-03-09 10:00:00+00"), "2024-03-09T10:00:00Z");
    assert.equal(timestampFromText("2024-03-09 10:00:00.123456+00"), "2024-03-09T10:00:00.123456Z");
    assert.equal(timestampFromText("2024-03-09 10:00:00"), "2024-03-09T10:00:00Z");
    assert.equal(timestampFromText("2024-03-09 10:00:00+05:30"), "2024-03-09T10:00:00+05:30");
    assert.equal(timestampFromText("infinity"), "infinity");
    assert.equal(timestampFromText("0044-03-15 00:00:00+00 BC"), "0044-03-15 00:00:00+00 BC");
  });

  test("normalizes each kind from its text form", () => {
    assert.equal(valueFromText(column("text", "text"), null), null);
    assert.equal(valueFromText(column("text", "text"), "hi"), "hi");
    assert.equal(valueFromText(column("boolean", "bool"), "true"), true);
    assert.equal(valueFromText(column("boolean", "bool"), "false"), false);
    assert.equal(valueFromText(column("date", "date"), "2024-02-29"), "2024-02-29");
    assert.equal(valueFromText(column("number", "int8"), "7"), 7);
    assert.deepEqual(valueFromText(column("json", "jsonb"), '{"a": [1, null]}'), { a: [1, null] });
    assert.equal(valueFromText(column("enum", '"s"."e"'), "won"), "won");
  });

  test("arrays arrive as JSON text of element texts and map element-wise", () => {
    assert.deepEqual(valueFromText(column("text", "text", true), '["a",null,"b\\"c"]'), [
      "a",
      null,
      'b"c',
    ]);
    assert.deepEqual(valueFromText(column("number", "int4", true), '["1","2"]'), [1, 2]);
    assert.deepEqual(
      valueFromText(column("timestamp", "timestamptz", true), '["2024-01-01 00:00:00+00"]'),
      ["2024-01-01T00:00:00Z"],
    );
    assert.deepEqual(valueFromText(column("number", "int4", true), '[["1"],["2"]]'), [[1], [2]]);
  });
});

describe("writing values", () => {
  test("validates and converts scalars per kind", () => {
    assert.equal(valueToParam(column("text", "text"), "x"), "x");
    assert.equal(valueToParam(column("text", "text"), 5), "5");
    assert.equal(valueToParam(column("number", "numeric"), 1.5), "1.5");
    assert.equal(valueToParam(column("number", "int8"), 1e21), "1000000000000000000000");
    assert.equal(valueToParam(column("number", "numeric"), " 12.30 "), "12.30");
    assert.equal(valueToParam(column("boolean", "bool"), false), "false");
    assert.equal(valueToParam(column("boolean", "bool"), "true"), "true");
    assert.equal(valueToParam(column("date", "date"), "2024-02-29"), "2024-02-29");
    assert.equal(
      valueToParam(column("timestamp", "timestamptz"), "2024-03-09T10:00:00.5+05:30"),
      "2024-03-09T10:00:00.5+05:30",
    );
    assert.equal(
      valueToParam(column("uuid", "uuid"), "0B6F3D1E-6A4B-4B1E-9F43-6F1C2F2D9A10"),
      "0B6F3D1E-6A4B-4B1E-9F43-6F1C2F2D9A10",
    );
    assert.equal(valueToParam(column("json", "jsonb"), { a: [1] }), '{"a":[1]}');
    assert.equal(valueToParam(column("other", "inet"), "10.0.0.1"), "10.0.0.1");
    assert.equal(valueToParam(column("number", "int4"), null), null);
  });

  test("rejects values that do not fit, naming the column", () => {
    const cases: [ColumnBinding, Parameters<typeof valueToParam>[1]][] = [
      [column("number", "numeric"), "abc"],
      [column("number", "numeric"), Number.NaN],
      [column("number", "numeric"), Number.POSITIVE_INFINITY],
      [column("number", "numeric"), ""],
      [column("boolean", "bool"), "yes"],
      [column("date", "date"), "2023-02-29"],
      [column("date", "date"), "29/02/2024"],
      [column("timestamp", "timestamptz"), "yesterday"],
      [column("timestamp", "timestamptz"), "2024-03-09T25:00:00Z"],
      [column("uuid", "uuid"), "not-a-uuid"],
      [column("enum", '"s"."e"'), ""],
      [column("text", "text"), { a: 1 }],
      [column("text", "text", true), "not a list"],
      [column("text", "text", true), [["nested"]]],
      [column("other", "text"), "read-only type"],
    ];
    for (const [binding, value] of cases) {
      assert.throws(() => valueToParam(binding, value), VALIDATION_ERROR, JSON.stringify(value));
    }
  });

  test("arrays become escaped array literals", () => {
    assert.equal(
      valueToParam(column("text", "text", true), ["a", 'b"c', "d\\e", null, "{x,y}"]),
      '{"a","b\\"c","d\\\\e",NULL,"{x,y}"}',
    );
    assert.equal(valueToParam(column("number", "int4", true), [1, 2]), '{"1","2"}');
    assert.equal(valueToParam(column("text", "text", true), []), "{}");
  });
});

describe("date and time validation", () => {
  test("dates are checked against the calendar, early years included", () => {
    // Years before 100 once failed: Date.UTC reads a two-digit year as 19xx.
    assert.equal(valueToParam(column("date", "date"), "0050-01-01"), "0050-01-01");
    assert.equal(isIsoTimestamp("0050-01-01T00:00:00Z"), true);
    assert.throws(() => valueToParam(column("date", "date"), "2023-02-29"));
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
