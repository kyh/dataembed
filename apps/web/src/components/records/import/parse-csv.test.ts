import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { MAX_IMPORT_FILE_ROWS, parseCsv, rowsLabel } from "./parse-csv";

describe("parseCsv", () => {
  test("reads the header row and the rows under it, every cell as text", () => {
    assert.deepEqual(parseCsv("name,amount\nAcme,10\nGlobex,20\n"), {
      headers: ["name", "amount"],
      rows: [
        ["Acme", "10"],
        ["Globex", "20"],
      ],
    });
  });

  test("drops a byte order mark, so the first header keeps its name", () => {
    assert.deepEqual(parseCsv("﻿name,amount\nAcme,10").headers, ["name", "amount"]);
  });

  test("detects the delimiter, and takes a file of one column", () => {
    assert.deepEqual(parseCsv("name;amount\nAcme;10").rows, [["Acme", "10"]]);
    assert.deepEqual(parseCsv("name\tamount\nAcme\t10").rows, [["Acme", "10"]]);
    assert.deepEqual(parseCsv("name\nAcme\nGlobex"), {
      headers: ["name"],
      rows: [["Acme"], ["Globex"]],
    });
  });

  test("names a blank header, fills a short row and leaves blank lines out", () => {
    assert.deepEqual(parseCsv("name,,amount\nAcme\n\n  \nGlobex,x,20"), {
      headers: ["name", "Column 2", "amount"],
      rows: [
        ["Acme", "", ""],
        ["Globex", "x", "20"],
      ],
    });
  });

  test("refuses a file without rows, and one past the cap", () => {
    assert.throws(() => parseCsv("name,amount\n"), /no rows under its header row/u);
    const rows = Array.from({ length: MAX_IMPORT_FILE_ROWS + 1 }, (_, index) => `row ${index}`);
    assert.throws(
      () => parseCsv(["name", ...rows].join("\n")),
      new RegExp(`has ${MAX_IMPORT_FILE_ROWS + 1} rows`, "u"),
    );
    assert.equal(parseCsv(["name", ...rows.slice(1)].join("\n")).rows.length, MAX_IMPORT_FILE_ROWS);
  });
});

describe("rowsLabel", () => {
  test("counts rows in words", () => {
    assert.equal(rowsLabel(1), "1 row");
    assert.equal(rowsLabel(1200), "1,200 rows");
  });
});
