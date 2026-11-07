import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { CellOpts } from "./data-grid-types";
import type { NumberCellValue } from "./data-grid-values";
import {
  combineDateAndTime,
  formatDateForDisplay,
  formatDateToString,
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  getEmptyCellValue,
  getIsSameJsonValue,
  getIsSameNumberCellValue,
  getNumberCellValue,
  getOptionsCellValue,
  getTextCellValue,
  getUrlHref,
  parseLocalDate,
  parseNumberCellText,
  parsePastedCellValue,
  parseTsv,
  quoteTsvField,
  serializeCellValue,
} from "./data-grid-values";

// Date-time cells work in the viewer's zone; pin one with a DST change (EST → EDT on 2026-03-08).
process.env.TZ = "America/New_York";

const DISPLAY_DATE: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "numeric",
  year: "numeric",
};
const DISPLAY_DATE_TIME: Intl.DateTimeFormatOptions = {
  ...DISPLAY_DATE,
  hour: "numeric",
  minute: "2-digit",
};
const isEnUs = new Intl.DateTimeFormat().resolvedOptions().locale === "en-US";
/** Newer ICU puts a narrow no-break space before AM/PM. */
const plainSpaces = (text: string) => text.replaceAll(/\s/gu, " ");

const USD: Intl.NumberFormatOptions = { currency: "USD", style: "currency" };
const YEN: Intl.NumberFormatOptions = { currency: "JPY", style: "currency" };
const PERCENT: Intl.NumberFormatOptions = { style: "percent" };

/** A stored value as a number cell shows it. */
const shownNumber = (value: JsonValue, options?: Intl.NumberFormatOptions, locale = "en-US") =>
  formatNumberCellValue(getNumberCellValue(value), options, locale);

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

  it("formats numbers grouped, up to 6 decimals, or as the column's currency", () => {
    assert.equal(formatNumberCellValue(4242, undefined, "en-US"), "4,242");
    assert.equal(formatNumberCellValue(2 / 3, undefined, "en-US"), "0.666667");
    assert.equal(
      formatNumberCellValue(4200, { currency: "EUR", style: "currency" }, "en-US"),
      "€4,200.00",
    );
    assert.equal(formatNumberCellValue(4242, undefined, "de-DE"), "4.242");
    assert.equal(formatNumberCellValue(null, undefined, "en-US"), "");
  });

  it("takes only the numbers a number cell allows", () => {
    const rating = { max: 5, min: 1, step: 1 };
    assert.equal(parseNumberCellText(" 3 ", rating), 3);
    for (const refused of ["0", "6", "3.5", "", "x"]) {
      assert.equal(parseNumberCellText(refused, rating), null, refused);
    }
    assert.equal(parseNumberCellText("0.3", { step: 0.1 }), 0.3);
    assert.equal(parseNumberCellText("-12.5"), -12.5);
  });

  it("reads a number a double would round as its text, trimmed", () => {
    for (const text of [
      "9007199254740993",
      "-9007199254740993",
      "0.1234567890123456789",
      "12345678901234567.50",
      "1.234567890123456789e5",
      `1${"0".repeat(400)}`,
      `0.${"0".repeat(400)}1`,
    ]) {
      assert.equal(getNumberCellValue(` ${text} `), text);
    }
  });

  it("reads a number a double holds as a number, however it's written", () => {
    assert.equal(getNumberCellValue("1.50"), 1.5);
    assert.equal(getNumberCellValue("123456789012345"), 123_456_789_012_345);
    assert.equal(getNumberCellValue("1000000000000000000000"), 1e21);
    assert.equal(getNumberCellValue("-1.5e3"), -1500);
  });

  it("reads no number from text that isn't a decimal", () => {
    for (const text of ["NaN", "Infinity", "-Infinity", "0x10", "1,000", ""]) {
      assert.equal(getNumberCellValue(text), null, text);
    }
  });

  it("takes a typed or pasted number with all its digits, inside the cell's limits", () => {
    const digits = "9007199254740993";
    assert.equal(parseNumberCellText(digits), digits);
    assert.equal(parseNumberCellText(digits, { max: 5, min: 1, step: 1 }), null);
    assert.deepEqual(parsePastedCellValue(digits, { variant: "number" }), { value: digits });
  });

  it("sees an editor closed unchanged as the same number, whatever its form", () => {
    const stored: NumberCellValue[] = [
      0.1 + 0.2,
      2 / 3,
      1_234_567_890_123_456,
      1e21,
      "9007199254740993",
    ];
    for (const value of stored) {
      const reopened = parseNumberCellText(String(value));
      assert.equal(getIsSameNumberCellValue(reopened, value), true, String(value));
    }
    assert.equal(getIsSameNumberCellValue(null, null), true);
    assert.equal(getIsSameNumberCellValue(null, 0), false);
    assert.equal(getIsSameNumberCellValue("9007199254740993", "9007199254740992"), false);
    assert.equal(getIsSameNumberCellValue("9007199254740993", 9_007_199_254_740_992), false);
  });

  it("formats every digit of a number a double would round", () => {
    assert.equal(shownNumber("9007199254740993"), "9,007,199,254,740,993");
    assert.equal(shownNumber("-9007199254740993"), "-9,007,199,254,740,993");
    assert.equal(
      shownNumber("123456789012345678901234567890"),
      "123,456,789,012,345,678,901,234,567,890",
    );
    assert.equal(shownNumber("0.1234567890123456789"), "0.1234567890123456789");
    assert.equal(shownNumber("-1234567890.123456789"), "-1,234,567,890.123456789");
    assert.equal(shownNumber("12345678901234567.50"), "12,345,678,901,234,567.5");
    assert.equal(shownNumber("1.234567890123456789e5"), "123,456.7890123456789");
  });

  it("formats every decimal a stored number has, past the format's own", () => {
    assert.equal(shownNumber(1.23456789), "1.23456789");
    assert.equal(shownNumber(-0.0000001), "-0.0000001");
    assert.equal(shownNumber(1e21), "1,000,000,000,000,000,000,000");
  });

  it("groups and marks exact digits as the locale does", () => {
    const digits = "-9007199254740993.5";
    assert.equal(shownNumber(digits, undefined, "de-DE"), "-9.007.199.254.740.993,5");
    assert.equal(shownNumber(digits, undefined, "en-IN"), "-9,00,71,99,25,47,40,993.5");
  });

  it("formats exact digits as a currency, keeping the currency's own decimals", () => {
    assert.equal(shownNumber("9007199254740993", USD), "$9,007,199,254,740,993.00");
    assert.equal(shownNumber("-9007199254740993.5", USD), "-$9,007,199,254,740,993.50");
    assert.equal(shownNumber("9007199254740993.129", USD), "$9,007,199,254,740,993.129");
    assert.equal(shownNumber("12.345", USD), "$12.345");
    assert.equal(shownNumber("1234.5", USD), "$1,234.50");
    assert.equal(shownNumber("9007199254740993", YEN), "¥9,007,199,254,740,993");
    assert.equal(shownNumber("9007199254740993.5", YEN), "¥9,007,199,254,740,993.5");
    assert.equal(
      plainSpaces(shownNumber("9007199254740993.5", USD, "de-DE")),
      "9.007.199.254.740.993,50 $",
    );
  });

  it("formats exact digits as a percent", () => {
    assert.equal(shownNumber("0.1234567890123456789", PERCENT), "12.34567890123456789%");
    assert.equal(shownNumber("-0.125", PERCENT), "-12.5%");
    assert.equal(shownNumber("90071992547409.93", PERCENT), "9,007,199,254,740,993%");
  });

  it("shows as it is a number no format writes exactly", () => {
    for (const text of [
      `0.${"1".repeat(101)}`,
      `-0.${"1".repeat(101)}`,
      `1${"0".repeat(400)}`,
      `-${"9".repeat(309)}`,
      `0.${"0".repeat(400)}1`,
    ]) {
      assert.equal(shownNumber(text), text);
    }
    const huge = `${"9".repeat(309)}.5`;
    assert.equal(shownNumber(huge, USD), huge);
  });

  it("formats digits up to the edge of what a format writes exactly", () => {
    const decimals = `0.${"1".repeat(100)}`;
    assert.equal(shownNumber(decimals), decimals);
    const widest = "9".repeat(308);
    assert.equal(shownNumber(widest).replaceAll(",", ""), widest);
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
    // Years before 100 stay as written (`new Date(50, 0, 1)` would be 1950).
    const early = parseLocalDate("0050-01-01");
    assert.equal(early?.getFullYear(), 50);
    assert.equal(early?.getMonth(), 0);
    assert.equal(early?.getDate(), 1);
    assert.equal(early?.getHours(), 0);
    // ...and are written back as they were read.
    assert.equal(early && formatDateToString(early), "0050-01-01");
    assert.equal(formatDateToString(new Date(2026, 9, 5)), "2026-10-05");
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
    assert.equal(parsePastedCellValue("7", { max: 5, min: 1, step: 1, variant: "number" }), null);
    assert.equal(parsePastedCellValue("  ", { variant: "number" }), null);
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

  it("re-joins unquoted multi-line fields and drops lines that never fill a row", () => {
    assert.deepEqual(parseTsv("a\tb\tc\nd\te\nf\tg", 3), [
      ["a", "b", "c"],
      ["d", "e\nf", "g"],
    ]);
    assert.deepEqual(parseTsv("a\tb\tc\nd\te\nf\tg\th", 3), [
      ["a", "b", "c"],
      ["f", "g", "h"],
    ]);
  });
});

describe("date-time cells", () => {
  const TIMESTAMP: CellOpts = { variant: "date", withTime: true };

  it("shows an instant's local date and time with withTime, and only the date without", () => {
    // 02:00 UTC on the 11th is 22:00 on the 10th in New York.
    const instant = "2026-03-11T02:00:00.000Z";
    const local = new Date(2026, 2, 10, 22, 0);
    const shown = formatDateForDisplay(instant, { withTime: true });
    assert.equal(shown, local.toLocaleString(undefined, DISPLAY_DATE_TIME));
    assert.match(shown, /10:00|22:00/u);
    assert.equal(formatDateForDisplay(instant), local.toLocaleDateString(undefined, DISPLAY_DATE));
    // A bare calendar date has no time to show.
    assert.equal(
      formatDateForDisplay("2026-03-10", { withTime: true }),
      new Date(2026, 2, 10).toLocaleDateString(undefined, DISPLAY_DATE),
    );
    assert.equal(formatDateForDisplay(null, { withTime: true }), "");
  });

  it("always shows a 4-digit year", () => {
    const shown = formatDateForDisplay("2026-10-25T12:44:00.000Z", { withTime: true });
    assert.match(shown, /2026/u);
    assert.match(formatDateForDisplay("2026-10-25"), /2026/u);
    if (isEnUs) {
      assert.equal(plainSpaces(shown), "10/25/2026, 8:44 AM");
      assert.equal(formatDateForDisplay("2026-10-25"), "10/25/2026");
    }
  });

  it("pins dates to en-US in UTC, whatever the viewer's zone and locale", () => {
    // 02:00 UTC on the 26th is still the 25th in New York: the pinned date is the UTC one.
    assert.equal(formatPinnedDate("2026-10-26T02:00:00.000Z"), "10/26/2026");
    assert.equal(formatPinnedDate(Date.UTC(2026, 0, 5)), "1/5/2026");
    assert.equal(
      plainSpaces(formatPinnedDateTime("2026-10-25T15:04:00.000Z")),
      "Oct 25, 2026, 3:04 PM UTC",
    );
    assert.equal(
      plainSpaces(formatPinnedDateTime(new Date("2026-10-26T02:00:00.000Z"))),
      "Oct 26, 2026, 2:00 AM UTC",
    );
  });

  it("keeps the local time of day when only the day changes", () => {
    // 14:30:15.250 EST; the new day is after the switch to EDT.
    const current = new Date(2026, 2, 5, 14, 30, 15, 250);
    const day = new Date(2026, 2, 20);
    const moved = combineDateAndTime({ current, day, time: "14:30" });
    assert.equal(moved.getTime(), new Date(2026, 2, 20, 14, 30, 15, 250).getTime());
    assert.equal(moved.toISOString(), "2026-03-20T18:30:15.250Z");
    // A cleared time input keeps the time too.
    assert.equal(combineDateAndTime({ current, day, time: "" }).getTime(), moved.getTime());
  });

  it("uses a typed time, and midnight when there is none", () => {
    const current = new Date(2026, 2, 5, 14, 30, 15);
    const day = new Date(2026, 2, 20);
    assert.equal(
      combineDateAndTime({ current, day, time: "09:05" }).toISOString(),
      "2026-03-20T13:05:00.000Z",
    );
    assert.equal(
      combineDateAndTime({ current: null, day, time: "" }).toISOString(),
      "2026-03-20T04:00:00.000Z",
    );
    assert.equal(
      combineDateAndTime({ current: null, day, time: "25:00" }).toISOString(),
      "2026-03-20T04:00:00.000Z",
    );
  });

  it("keeps a day before year 100 as it is", () => {
    const day = parseLocalDate("0050-01-01");
    assert.ok(day);
    const combined = combineDateAndTime({ current: null, day, time: "09:05" });
    assert.equal(combined.getFullYear(), 50);
    assert.equal(combined.getHours(), 9);
    assert.equal(combined.getMinutes(), 5);
  });

  it("pastes ISO instants and calendar dates (local midnight) as instants", () => {
    assert.deepEqual(parsePastedCellValue("2026-03-10T18:30:00.000Z", TIMESTAMP), {
      value: "2026-03-10T18:30:00.000Z",
    });
    assert.deepEqual(parsePastedCellValue("2026-03-10T14:30:00-04:00", TIMESTAMP), {
      value: "2026-03-10T18:30:00.000Z",
    });
    assert.deepEqual(parsePastedCellValue("2026-03-10", TIMESTAMP), {
      value: "2026-03-10T04:00:00.000Z",
    });
    assert.deepEqual(parsePastedCellValue("", TIMESTAMP), { value: null });
    assert.equal(parsePastedCellValue("not a date", TIMESTAMP), null);
  });

  it("still pastes a calendar date into a date cell without withTime", () => {
    assert.deepEqual(parsePastedCellValue("2026-03-11T02:00:00.000Z", { variant: "date" }), {
      value: "2026-03-10",
    });
  });
});
