import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { CellOpts } from "./data-grid-types";
import {
  getEmptyCellValue,
  getIsSameJsonValue,
  getNumberCellValue,
  getOptionsCellValue,
  getTextCellValue,
  getUrlHref,
  parseLocalDate,
  parsePastedCellValue,
  parseTsv,
  quoteTsvField,
  serializeCellValue,
} from "./data-grid-values";

const STATUS: CellOpts = {
  options: [
    { color: "green", label: "Active", value: "active" },
    { label: "Churned", value: "churned" },
  ],
  variant: "select",
};

const TAGS: CellOpts = {
  options: [
    { label: "Enterprise", value: "enterprise" },
    { label: "SMB", value: "smb" },
  ],
  variant: "multi-select",
};

describe("cell value coercion", () => {
  it("reads any JSON value as text", () => {
    const missing = new Map<string, JsonValue>().get("missing");
    assert.equal(getTextCellValue(missing), "");
    assert.equal(getTextCellValue(null), "");
    assert.equal(getTextCellValue(42), "42");
    assert.equal(getTextCellValue(false), "false");
    assert.equal(getTextCellValue(["a", "b"]), '["a","b"]');
  });

  it("reads numbers from numbers and numeric strings only", () => {
    assert.equal(getNumberCellValue(3.5), 3.5);
    assert.equal(getNumberCellValue("12"), 12);
    assert.equal(getNumberCellValue(" "), null);
    assert.equal(getNumberCellValue("abc"), null);
    assert.equal(getNumberCellValue(null), null);
  });

  it("keeps only string-like option values", () => {
    assert.deepEqual(getOptionsCellValue(["a", 2, null, { b: 1 }]), ["a", "2"]);
    assert.deepEqual(getOptionsCellValue("a"), []);
  });

  it("clears to the variant's empty value", () => {
    assert.equal(getEmptyCellValue("checkbox"), false);
    assert.deepEqual(getEmptyCellValue("multi-select"), []);
    assert.equal(getEmptyCellValue("short-text"), null);
    assert.equal(getEmptyCellValue(), null);
  });

  it("compares JSON values structurally", () => {
    assert.ok(getIsSameJsonValue(["a"], ["a"]));
    assert.ok(getIsSameJsonValue(undefined, null));
    assert.ok(!getIsSameJsonValue("1", 1));
  });

  it("parses calendar dates without a time zone shift", () => {
    const date = parseLocalDate("2024-02-29");
    assert.equal(date?.getFullYear(), 2024);
    assert.equal(date?.getMonth(), 1);
    assert.equal(date?.getDate(), 29);
    assert.equal(parseLocalDate("2023-02-29"), null);
    assert.equal(parseLocalDate("not a date"), null);
  });

  it("refuses dangerous URLs and adds a scheme to bare domains", () => {
    assert.equal(getUrlHref(["javascript", "alert(1)"].join(":")), "");
    assert.equal(getUrlHref("example.com"), "https://example.com");
    assert.equal(getUrlHref("http://example.com"), "http://example.com");
  });
});

describe("clipboard", () => {
  it("serializes multi-select as JSON so it pastes back intact", () => {
    const text = serializeCellValue(["enterprise", "smb"], "multi-select");
    assert.deepEqual(parsePastedCellValue(text, TAGS), { value: ["enterprise", "smb"] });
  });

  it("quotes fields that would break TSV", () => {
    assert.equal(quoteTsvField("plain"), "plain");
    assert.equal(quoteTsvField("two\nlines"), '"two\nlines"');
    assert.equal(quoteTsvField('"quoted"'), '"""quoted"""');
  });

  it("parses pasted values per variant, rejecting what doesn't fit", () => {
    assert.deepEqual(parsePastedCellValue("12.5", { variant: "number" }), { value: 12.5 });
    assert.equal(parsePastedCellValue("12abc", { variant: "number" }), null);
    assert.deepEqual(parsePastedCellValue("yes", { variant: "checkbox" }), { value: true });
    assert.equal(parsePastedCellValue("maybe", { variant: "checkbox" }), null);
    assert.deepEqual(parsePastedCellValue("2024-05-01", { variant: "date" }), {
      value: "2024-05-01",
    });
    assert.deepEqual(parsePastedCellValue("active", STATUS), { value: "active" });
    assert.deepEqual(parsePastedCellValue("Churned", STATUS), { value: "churned" });
    assert.equal(parsePastedCellValue("unknown", STATUS), null);
    assert.deepEqual(parsePastedCellValue("SMB, nope", TAGS), { value: ["smb"] });
    assert.equal(parsePastedCellValue("nope", TAGS), null);
    assert.deepEqual(parsePastedCellValue("example.com", { variant: "url" }), {
      value: "example.com",
    });
    assert.deepEqual(parsePastedCellValue("", { variant: "short-text" }), { value: null });
    assert.deepEqual(parsePastedCellValue('["a","b"]'), { value: "a, b" });
  });

  it("parses TSV, including quoted multi-line fields", () => {
    assert.deepEqual(parseTsv("a\tb\nc\td", 2), [
      ["a", "b"],
      ["c", "d"],
    ]);
    assert.deepEqual(parseTsv('"line 1\nline 2"\tx', 2), [["line 1\nline 2", "x"]]);
    assert.deepEqual(parseTsv("single", 3), [["single"]]);
  });
});
