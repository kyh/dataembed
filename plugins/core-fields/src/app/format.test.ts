import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { formatDateForDisplay, formatNumberCellValue } from "@repo/datagrid/lib/data-grid-values";
import { makeAttribute } from "@repo/plugin-sdk/testing";

import {
  currencyFormatOf,
  formatCheckbox,
  formatCurrency,
  formatDate,
  formatMultiSelect,
  formatNumber,
  formatSelect,
  formatTimestamp,
} from "./format";

const field = (type: string, config: Attribute["config"] = {}) =>
  makeAttribute({ config, slug: "field", type });

const pinned = { viewer: false };
const viewer = { viewer: true };

describe("core values as text", () => {
  test("formats money in the field's currency, numbers with separators", () => {
    assert.equal(
      formatCurrency(field("currency", { currency: "EUR" }), 1234.5, pinned),
      "€1,234.50",
    );
    assert.equal(formatCurrency(field("currency"), "2500", pinned), "$2,500.00");
    assert.equal(formatNumber(field("number"), 1_250_000, pinned), "1,250,000");
    assert.equal(formatNumber(field("number"), "not a number", pinned), "not a number");
  });

  test("shows every digit of a number a double would round, as numbers and as money", () => {
    const number = field("number");
    assert.equal(formatNumber(number, "9007199254740993", pinned), "9,007,199,254,740,993");
    assert.equal(formatNumber(number, "-9007199254740993", pinned), "-9,007,199,254,740,993");
    assert.equal(formatNumber(number, "0.1234567890123456789", pinned), "0.1234567890123456789");
    assert.equal(formatNumber(number, 1.23456789, pinned), "1.23456789");
    assert.equal(formatNumber(number, 123_456_789.1234567, pinned), "123,456,789.1234567");
    assert.equal(
      formatCurrency(field("currency"), 123_456_789.1234567, pinned),
      "$123,456,789.1234567",
    );
    assert.equal(
      formatCurrency(field("currency", { currency: "EUR" }), "9007199254740993.129", pinned),
      "€9,007,199,254,740,993.129",
    );
    assert.equal(
      formatCurrency(field("currency"), "-9007199254740993", pinned),
      "-$9,007,199,254,740,993.00",
    );
  });

  test("once hydrated, numbers read as the grid shows them, in the viewer's locale", () => {
    const digits = "-9007199254740993.5";
    assert.equal(formatNumber(field("number"), digits, viewer), formatNumberCellValue(digits));
    const money = field("currency", { currency: "EUR" });
    assert.equal(
      formatCurrency(money, digits, viewer),
      formatNumberCellValue(digits, currencyFormatOf(money)),
    );
  });

  test("groups a number past a double's range, and marks it as money", () => {
    const huge = `1${"0".repeat(400)}`;
    assert.equal(formatNumber(field("number"), huge, pinned), `10${",000".repeat(133)}`);
    assert.equal(formatCurrency(field("currency"), huge, pinned), `$10${",000".repeat(133)}.00`);
  });

  test("shows what isn't a number as it is", () => {
    const number = field("number");
    assert.equal(formatNumber(number, "NaN", pinned), "NaN");
    assert.equal(formatNumber(number, "Infinity", pinned), "Infinity");
  });

  test("shows option labels for selects", () => {
    const options = [
      { color: "blue" as const, label: "Qualified", value: "qualified" },
      { color: "green" as const, label: "Won", value: "won" },
    ];
    assert.equal(formatSelect(field("select", { options }), "won", pinned), "Won");
    assert.equal(
      formatMultiSelect(field("multi_select", { options }), ["qualified", "other"], pinned),
      "Qualified, other",
    );
  });

  test("pins dates to UTC so the server and the first client render agree", () => {
    assert.equal(formatDate(field("date"), "2026-01-31", pinned), "1/31/2026");
    assert.equal(
      formatTimestamp(field("timestamp"), "2026-01-31T09:30:00Z", pinned),
      "Jan 31, 2026, 9:30 AM UTC",
    );
  });

  test("once hydrated, dates read as the grid shows them, in the viewer's zone", () => {
    const instant = "2026-10-21T04:30:00.000Z";
    assert.equal(
      formatTimestamp(field("timestamp"), instant, viewer),
      formatDateForDisplay(instant, { withTime: true }),
    );
    assert.equal(
      formatDate(field("date"), "2026-10-15", viewer),
      formatDateForDisplay("2026-10-15"),
    );
  });

  test("shows what a connected Postgres returns that isn't a plain date as it is", () => {
    for (const text of ["infinity", "-infinity", "0044-03-15 BC", "12000-01-01", "5874897-12-31"]) {
      assert.equal(formatDate(field("date"), text, pinned), text);
      assert.equal(formatDate(field("date"), text, viewer), text);
    }
    for (const text of [
      "infinity",
      "-infinity",
      "0044-03-15 09:30:00+00 BC",
      "0044-03-15 09:30:00 BC",
      "12000-01-01 09:30:00+00",
      "294276-12-31 23:59:59",
    ]) {
      assert.equal(formatTimestamp(field("timestamp"), text, pinned), text);
      assert.equal(formatTimestamp(field("timestamp"), text, viewer), text);
    }
  });

  test("reads the last day a plain date holds", () => {
    assert.equal(formatDate(field("date"), "9999-12-31", pinned), "12/31/9999");
    assert.equal(
      formatTimestamp(field("timestamp"), "9999-12-31T23:59:59Z", pinned),
      "Dec 31, 9999, 11:59 PM UTC",
    );
  });

  test("checkboxes read as words", () => {
    assert.equal(formatCheckbox(field("checkbox"), true, pinned), "Yes");
    assert.equal(formatCheckbox(field("checkbox"), false, pinned), "No");
  });
});
