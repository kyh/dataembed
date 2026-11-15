import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

import type { CellOpts } from "./data-grid-types";
import type { NumberCellValue } from "./data-grid-values";
import {
  formatDateForDisplay,
  formatDateToString,
  formatNumberCellValue,
  formatPinnedDate,
  formatPinnedDateTime,
  formatTsv,
  getEmptyCellValue,
  getIsSameCellValue,
  getNumberCellValue,
  getOptionIndex,
  getOptionsCellValue,
  getTextCellValue,
  getTimestampDraft,
  parseLocalDate,
  parseNumberCellText,
  parsePastedCellValue,
  parseTsv,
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
    for (const text of ["NaN", "Infinity", "1,000"]) {
      assert.equal(getNumberCellValue(text), null, text);
    }
    assert.equal(getNumberCellValue(null), null);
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

  it("holds the digits to a cell's limits, not the double they round to", () => {
    const rating = { max: 5, min: 1, step: 1 };
    for (const refused of [
      "1.00000000000000000001",
      "5.00000000000000000001",
      "0.99999999999999999999",
    ]) {
      assert.equal(parseNumberCellText(refused, rating), null, refused);
      assert.deepEqual(parsePastedCellValue(refused, { variant: "number", ...rating }), null);
    }
    assert.equal(parseNumberCellText("5.000000000000000000000", rating), 5);
  });

  it("reads a number a double would change as its text, trimmed", () => {
    for (const text of [
      "9007199254740993",
      "-9007199254740993",
      "0.1234567890123456789",
      "12345678901234567.50",
      "1.234567890123456789e5",
      `1${"0".repeat(400)}`,
      `0.${"0".repeat(400)}1`,
      "1e400",
      "1e-400",
      "-1e-400",
      "1.23456789012345e-320",
      "1e999999999",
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

  it("reads a double's own digits as that double, however long they run", () => {
    for (const value of [
      0.1 + 0.2,
      2 / 3,
      1_234_567_890_123_456,
      123_456_789.1234567,
      1.2345678901234566e-7,
      5e-324,
      Number.MAX_VALUE,
    ]) {
      assert.equal(getNumberCellValue(String(value)), value);
      assert.deepEqual(parsePastedCellValue(String(value), { variant: "number" }), { value });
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
      assert.ok(
        getIsSameCellValue(value, parseNumberCellText(String(value)), "number"),
        `${value}`,
      );
    }
  });

  it("sees a number cell's value as the same number, whichever way each reads", () => {
    const same: [JsonValue, JsonValue][] = [
      [1_234_567_890_123_456, "1234567890123456"],
      [123_456_789.1234567, "123456789.1234567"],
      [0.1 + 0.2, "0.30000000000000004"],
      [1.2345678901234566e-7, "0.00000012345678901234566"],
      ["1234567890.123456", 1_234_567_890.123456],
      ["1234567890123456.50", 1_234_567_890_123_456.5],
      ["1.50", 1.5],
      [1e21, "1000000000000000000000"],
      ["0", "-0.00"],
    ];
    for (const [stored, written] of same) {
      assert.equal(getIsSameCellValue(stored, written, "number"), true, String(written));
      assert.equal(getIsSameCellValue(written, stored, "number"), true, String(written));
    }
    const changed: [JsonValue, JsonValue][] = [
      ["9007199254740993", 9_007_199_254_740_992],
      ["0.1000000000000000000000001", 0.1],
      ["1e-400", 0],
      ["1e-400", "1e-401"],
      [5, -5],
      ["NaN", null],
      ["1e999999999", "2e999999999"],
    ];
    for (const [stored, written] of changed) {
      assert.equal(getIsSameCellValue(stored, written, "number"), false, String(stored));
    }
  });

  it("sees text in any other cell as the text it is", () => {
    assert.equal(getIsSameCellValue("1.50", "1.5", "short-text"), false);
    assert.equal(getIsSameCellValue("1.50", 1.5), false);
    assert.equal(getIsSameCellValue("a", "a", "short-text"), true);
    assert.ok(getIsSameCellValue(undefined, null));
    assert.ok(getIsSameCellValue(["a"], ["a"]));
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

  it("shows a double's shortest digits whole, written out in plain decimals", () => {
    assert.equal(shownNumber(123_456_789.1234567), "123,456,789.1234567");
    assert.equal(shownNumber(0.1234567890123456), "0.1234567890123456");
    assert.equal(shownNumber(1.2345678901234566e-7), "0.00000012345678901234566");
    assert.equal(shownNumber(0.1 + 0.2), "0.30000000000000004");
    assert.equal(shownNumber(-(0.1 + 0.2)), "-0.30000000000000004");
    assert.equal(shownNumber(1_234_567_890_123_456), "1,234,567,890,123,456");
    assert.equal(shownNumber(1.5e-300), `0.${"0".repeat(299)}15`);
    assert.equal(shownNumber(5e-324), `0.${"0".repeat(323)}5`);
    assert.equal(
      shownNumber(Number.MAX_VALUE).replaceAll(",", ""),
      `17976931348623157${"0".repeat(292)}`,
    );
    assert.equal(shownNumber(0), "0");
    assert.equal(shownNumber(-0), "0");
  });

  it("takes a format's decimals as a floor, never a cap", () => {
    assert.equal(shownNumber(123_456_789.1234567, USD), "$123,456,789.1234567");
    assert.equal(shownNumber(0.1 + 0.2, USD), "$0.30000000000000004");
    assert.equal(shownNumber(12.345, USD), "$12.345");
    assert.equal(shownNumber(1234.5, USD), "$1,234.50");
    assert.equal(shownNumber(0, USD), "$0.00");
    assert.equal(shownNumber(0.5, YEN), "¥0.5");
    assert.equal(shownNumber(12, YEN), "¥12");
    assert.equal(plainSpaces(shownNumber(1, { currency: "KWD", style: "currency" })), "KWD 1.000");
  });

  it("groups and marks exact digits as the locale does", () => {
    const digits = "-9007199254740993.5";
    assert.equal(shownNumber(digits, undefined, "de-DE"), "-9.007.199.254.740.993,5");
    assert.equal(shownNumber(digits, undefined, "en-IN"), "-9,00,71,99,25,47,40,993.5");
  });

  it("writes what Intl writes wherever Intl is exact", () => {
    const options: Intl.NumberFormatOptions[] = [
      {},
      USD,
      YEN,
      PERCENT,
      { currency: "EUR", style: "currency" },
      { currency: "USD", currencySign: "accounting", style: "currency" },
    ];
    const values: `${number}`[] = ["0", "1234.5", "-1234567.891", "0.001", "-0.5", "1000000"];
    for (const locale of [
      "en-US",
      "de-DE",
      "fr-FR",
      "en-IN",
      "es-ES",
      "ar-EG",
      "hi-IN-u-nu-deva",
      "de-AT",
      "de-CH",
      "fr-CH",
      "pt-PT",
    ]) {
      for (const option of options) {
        const exact = new Intl.NumberFormat(locale, { ...option, maximumFractionDigits: 20 });
        for (const value of values) {
          assert.equal(
            shownNumber(value, option, locale),
            exact.format(value),
            `${locale} ${value}`,
          );
        }
      }
    }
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

  it("scales a percent on its decimal text, never on the double", () => {
    assert.equal(shownNumber(0.07, PERCENT), "7%");
    assert.equal(shownNumber("0.07", PERCENT), "7%");
    assert.equal(shownNumber(1.1, PERCENT), "110%");
    assert.equal(shownNumber(0.285, PERCENT), "28.5%");
    assert.equal(shownNumber(0.1 + 0.2, PERCENT), "30.000000000000004%");
    assert.equal(shownNumber(5e-324, PERCENT), `0.${"0".repeat(321)}5%`);
    assert.equal(shownNumber(0, PERCENT), "0%");
    assert.equal(shownNumber(-0.07, PERCENT, "de-DE").replaceAll(/\s/gu, ""), "-7%");
  });

  it("groups and marks an integer of any size, with its currency", () => {
    const huge = `1${"0".repeat(400)}`;
    assert.equal(shownNumber(`1${"0".repeat(33)}`), `1${",000".repeat(11)}`);
    assert.equal(shownNumber(huge), `10${",000".repeat(133)}`);
    assert.equal(shownNumber(`-${huge}`), `-10${",000".repeat(133)}`);
    assert.equal(shownNumber(huge, USD), `$10${",000".repeat(133)}.00`);
    assert.equal(plainSpaces(shownNumber(huge, USD, "de-DE")), `10${".000".repeat(133)},00 $`);
    assert.equal(shownNumber(`${"9".repeat(309)}.5`, USD), `$${"999,".repeat(102)}999.50`);
    assert.equal(shownNumber(`9${"0".repeat(131_071)}`).replaceAll(",", "").length, 131_072);
  });

  it("keeps every digit of a long fraction, with the locale's separator", () => {
    const ones = "1".repeat(101);
    assert.equal(shownNumber(`0.${ones}`), `0.${ones}`);
    assert.equal(shownNumber(`-0.${ones}`), `-0.${ones}`);
    assert.equal(shownNumber(`0.${ones}`, undefined, "de-DE"), `0,${ones}`);
    assert.equal(shownNumber(`0.${"0".repeat(400)}1`), `0.${"0".repeat(400)}1`);
    assert.equal(shownNumber("1e-400"), `0.${"0".repeat(399)}1`);
    assert.equal(shownNumber("1.23456789012345e-320"), `0.${"0".repeat(319)}123456789012345`);
    assert.equal(shownNumber(`1234.${ones}`, USD), `$1,234.${ones}`);
    assert.equal(shownNumber(`1.${"7".repeat(16_383)}`), `1.${"7".repeat(16_383)}`);
  });

  it("writes a long fraction in the locale's numerals", () => {
    const shown = shownNumber("0.0120000000000000000000000000000000000001", undefined, "ar-EG");
    assert.equal(shown, `٠٫٠١٢${"٠".repeat(36)}١`);
  });

  it("shows as it is an exponent no one can read written out", () => {
    for (const text of ["1e999999999", "-1.5e-999999999", "1e131073"]) {
      assert.equal(shownNumber(text), text);
      assert.equal(shownNumber(text, USD), text);
    }
    assert.equal(shownNumber("1e131071").length, 174_762);
  });

  it("keeps only string-like option values", () => {
    assert.deepEqual(getOptionsCellValue(["a", 2, null, { b: 1 }]), ["a", "2"]);
    assert.deepEqual(getOptionsCellValue("a"), []);
  });

  it("indexes a column's options by value once per options array", () => {
    const options = [
      { label: "Lead", value: "lead" },
      { label: "Won", value: "won" },
    ];
    const index = getOptionIndex(options);
    assert.equal(index.get("won")?.label, "Won");
    assert.equal(index.get("lost"), undefined);
    assert.equal(getOptionIndex(options), index);
    assert.notEqual(getOptionIndex([...options]), index);
  });

  it("clears to the variant's empty value", () => {
    assert.equal(getEmptyCellValue("checkbox"), false);
    assert.deepEqual(getEmptyCellValue("multi-select"), []);
    assert.equal(getEmptyCellValue("short-text"), null);
    assert.equal(getEmptyCellValue(), null);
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
});

describe("clipboard", () => {
  it("serializes multi-select as JSON so it pastes back intact", () => {
    const text = serializeCellValue(["enterprise", "smb"], "multi-select");
    assert.deepEqual(parsePastedCellValue(text, TAGS), { value: ["enterprise", "smb"] });
  });

  it("writes TSV, quoting the fields that would break it", () => {
    assert.equal(
      formatTsv([
        ["plain", "two\nlines"],
        ['"quoted"', ""],
      ]),
      'plain\t"two\nlines"\n"""quoted"""\t',
    );
  });

  it("reads back the blank cells of a one-column copy, the last one too", () => {
    for (const rows of [
      [["Ann"], [""], ["Bob"]],
      [["two\nlines"], [""], ["c"]],
      [["Ann"], [""]],
      [["two\nlines"], [""]],
      [[""], [""]],
    ]) {
      assert.deepEqual(parseTsv(formatTsv(rows)), rows, JSON.stringify(rows));
      // A spreadsheet ends its last row with a line ending too.
      assert.deepEqual(parseTsv(`${formatTsv(rows)}\n`), rows, JSON.stringify(rows));
    }
    assert.equal(formatTsv([[""]]), "", "a lone blank cell copies as nothing");
    assert.equal(formatTsv([["Ann"], [""], ["Bob"]]), "Ann\n\nBob");
    assert.deepEqual(parseTsv(""), []);
  });

  it("writes a cell as the text it is: a quote or an outer space in it quotes nothing", () => {
    assert.equal(formatTsv([['24" monitor']]), '24" monitor');
    assert.equal(formatTsv([[" x ", 'say "hi"']]), ' x \tsay "hi"');
    const tags = serializeCellValue(["enterprise", "smb"], "multi-select");
    assert.equal(formatTsv([[tags]]), tags);
  });

  it("reads back the TSV it wrote, a later row's first field too", () => {
    const rows = [
      ["plain", "x"],
      ["two\nlines", 'say "hi"'],
      ['"quoted"', "a\tb"],
      ["", " outer spaces "],
    ];
    assert.deepEqual(parseTsv(formatTsv(rows)), rows);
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
    assert.equal(
      parsePastedCellValue(["javascript", "alert(1)"].join(":"), { variant: "url" }),
      null,
    );
    for (const text of ["mailto:a@b.co", "N/A", "{}", "localhost:3000"]) {
      assert.equal(parsePastedCellValue(text, { variant: "url" }), null, text);
    }
    assert.deepEqual(parsePastedCellValue("", { variant: "short-text" }), { value: null });
    assert.deepEqual(parsePastedCellValue('["a","b"]'), { value: "a, b" });
  });

  it("parses TSV, including quoted multi-line fields", () => {
    assert.deepEqual(parseTsv("a\tb\nc\td"), [
      ["a", "b"],
      ["c", "d"],
    ]);
    assert.deepEqual(parseTsv('"line 1\nline 2"\tx'), [["line 1\nline 2", "x"]]);
    assert.deepEqual(parseTsv("single"), [["single"]]);
  });

  it("parses a quoted field that starts a later line", () => {
    assert.deepEqual(parseTsv('a\tb\n"multi\nline"\tc'), [
      ["a", "b"],
      ["multi\nline", "c"],
    ]);
    // A spreadsheet's rows end in CRLF, the last one too.
    assert.deepEqual(parseTsv('a\tb\r\n"multi\nline"\tc\r\n'), [
      ["a", "b"],
      ["multi\nline", "c"],
    ]);
  });

  it("ends a row at CRLF whatever quotes the cells before it hold", () => {
    // A spreadsheet leaves a quote inside a one-line cell as it is.
    assert.deepEqual(parseTsv('5" pipe\tx\r\n"multi\nline"\ty\r\n'), [
      ['5" pipe', "x"],
      ["multi\nline", "y"],
    ]);
    assert.deepEqual(parseTsv('5" pipe\tx\n"two\r\nlines"\ty'), [
      ['5" pipe', "x"],
      ["two\nlines", "y"],
    ]);
  });

  it("keeps quotes that close no field as the text they are", () => {
    assert.deepEqual(parseTsv('"Hello" she said\tb\nc\td'), [
      ['"Hello" she said', "b"],
      ["c", "d"],
    ]);
  });

  it("reads a quote-led cell beside a quoted one as the text it is", () => {
    assert.deepEqual(parseTsv('"Hello" she said\tx\ty\n"multi\nline"\tp\tq'), [
      ['"Hello" she said', "x", "y"],
      ["multi\nline", "p", "q"],
    ]);
    assert.deepEqual(parseTsv('"multi\nline"\n"Hello" she said'), [
      ["multi\nline"],
      ['"Hello" she said'],
    ]);
  });

  it("re-joins unquoted multi-line fields and drops lines that never fill a row", () => {
    assert.deepEqual(parseTsv("a\tb\tc\nd\te\nf\tg"), [
      ["a", "b", "c"],
      ["d", "e\nf", "g"],
    ]);
    assert.deepEqual(parseTsv("a\tb\tc\nd\te\nf\tg\th"), [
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

describe("getTimestampDraft", () => {
  // 14:30 EST on 2026-03-05.
  const current = new Date("2026-03-05T19:30:00.000Z");
  const now = new Date("2026-03-12T15:00:00.000Z");

  it("moves the stored instant to a picked day, keeping its time of day to the millisecond", () => {
    // 14:30:15.250 EST; the new day is after the switch to EDT. A cleared time input keeps it too.
    const stored = new Date(2026, 2, 5, 14, 30, 15, 250);
    for (const time of ["14:30", ""]) {
      assert.equal(
        getTimestampDraft({
          current: stored,
          day: new Date(2026, 2, 20),
          initialTime: "14:30",
          now,
          time,
        }),
        "2026-03-20T18:30:15.250Z",
        time,
      );
    }
  });

  it("puts a picked day at local midnight when no time is typed", () => {
    for (const time of ["", "25:00"]) {
      assert.equal(
        getTimestampDraft({
          current: null,
          day: new Date(2026, 2, 20),
          initialTime: "",
          now,
          time,
        }),
        "2026-03-20T04:00:00.000Z",
        time,
      );
    }
  });

  it("keeps a day before year 100 as it is", () => {
    const day = parseLocalDate("0050-01-01");
    assert.ok(day);
    const draft = getTimestampDraft({ current: null, day, initialTime: "", now, time: "09:05" });
    assert.ok(draft);
    const written = new Date(draft);
    assert.equal(written.getFullYear(), 50);
    assert.equal(written.getHours(), 9);
    assert.equal(written.getMinutes(), 5);
  });

  it("writes a changed time alone on the stored day", () => {
    assert.equal(
      getTimestampDraft({ current, day: null, initialTime: "14:30", now, time: "09:05" }),
      "2026-03-05T14:05:00.000Z",
    );
  });

  it("writes a time typed into an empty cell on today", () => {
    assert.equal(
      getTimestampDraft({ current: null, day: null, initialTime: "", now, time: "09:05" }),
      "2026-03-12T13:05:00.000Z",
    );
  });

  it("is null when nothing changed", () => {
    assert.equal(
      getTimestampDraft({ current, day: null, initialTime: "14:30", now, time: "14:30" }),
      null,
    );
    assert.equal(
      getTimestampDraft({ current: null, day: null, initialTime: "", now, time: "" }),
      null,
    );
  });

  it("is null for the stored instant spelled without milliseconds", () => {
    const stored = parseLocalDate("2026-03-05T19:30:00Z");
    assert.ok(stored);
    assert.equal(
      getTimestampDraft({
        current: stored,
        day: new Date(2026, 2, 5),
        initialTime: "14:30",
        now,
        time: "14:30",
      }),
      null,
    );
  });
});
