import assert from "node:assert/strict";
import { test } from "node:test";

import { exportFileName, tableText, toCsv, toJson, toMarkdown } from "./export-rows.ts";

test("CSV quotes what needs it and ends every line with CRLF", () => {
  const csv = toCsv({
    columns: ["name", "note"],
    rows: [
      ["Acme, Inc.", 'said "hi"'],
      ["two\nlines", null],
      ["plain", "text"],
      [" padded", "end "],
    ],
  });

  assert.equal(
    csv,
    'name,note\r\n"Acme, Inc.","said ""hi"""\r\n"two\nlines",\r\nplain,text\r\n" padded","end "\r\n',
  );
});

test("CSV writes a cell a spreadsheet would run as text, but leaves numbers alone", () => {
  const csv = toCsv({
    columns: ["value"],
    rows: [["=HYPERLINK(1)"], ["+1"], ["-12.5"], ["@SUM(A1)"], ["\tx"], ["-2+3+cmd|' /C calc'!A0"]],
  });

  assert.deepEqual(csv.split("\r\n").slice(1, -1), [
    "'=HYPERLINK(1)",
    "+1",
    "-12.5",
    "'@SUM(A1)",
    "'\tx",
    "'-2+3+cmd|' /C calc'!A0",
  ]);
});

test("CSV writes lists comma-joined and objects as JSON, as the grid shows them", () => {
  const csv = toCsv({
    columns: ["tags", "data", "n", "ok"],
    rows: [[["a", "b"], { k: 1 }, 3, true]],
  });

  assert.equal(csv.split("\r\n")[1], '"a, b","{""k"":1}",3,true');
});

test("JSON keys rows by column name, a repeated name numbered", () => {
  const json: unknown = JSON.parse(
    toJson({ columns: ["count", "count", "name"], rows: [["1", "2", null]] }),
  );

  assert.deepEqual(json, [{ count: "1", count_2: "2", name: null }]);
});

test("an export's file name is the name's slug and the day", () => {
  const day = new Date("2026-11-08T12:00:00Z");
  assert.equal(exportFileName("Deals · All deals", "csv", day), "deals-all-deals-2026-11-08.csv");
  assert.equal(exportFileName("Société", "json", day), "societe-2026-11-08.json");
  assert.equal(exportFileName("★", "csv", day), "export-2026-11-08.csv");
  assert.equal(exportFileName("Deals", "md", day), "deals-2026-11-08.md");
});

test("Markdown is a table with its pipes escaped and a cell's lines kept as <br>", () => {
  const markdown = toMarkdown({
    columns: ["name", "a|b"],
    rows: [
      ["Acme | Co", "two\nlines"],
      [["x", "y"], null],
      [{ k: 1 }, "back\\slash"],
    ],
  });

  assert.equal(
    markdown,
    [
      "| name | a\\|b |",
      "| --- | --- |",
      "| Acme \\| Co | two<br>lines |",
      "| x, y |  |",
      '| {"k":1} | back\\\\slash |',
      "",
    ].join("\n"),
  );
});

test("rows copy as CSV or Markdown", () => {
  const table = { columns: ["n"], rows: [["=1"]] };
  assert.equal(tableText(table, "csv"), "n\r\n'=1\r\n");
  assert.equal(tableText(table, "md"), "| n |\n| --- |\n| =1 |\n");
});
