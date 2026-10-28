import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";

import { createdRow, isReadBack, withCreatedRows, withWrittenRecords } from "./written-records";

const row = (id: string, name: string): RecordRow => ({
  cells: {},
  id,
  values: { id, name },
});
/** What a write returns for a record it couldn't read back. */
const idOnly = (id: string): RecordRow => ({ cells: {}, id, values: {} });

describe("written records", () => {
  test("a record returned with its id only wasn't read back", () => {
    assert.equal(isReadBack(row("1", "Ada")), true);
    assert.equal(isReadBack(idOnly("1")), false);
  });

  test("a read-back record replaces its row; one with its id only leaves the row as shown", () => {
    // The rows as shown: both edits already applied optimistically.
    const shown = [row("1", "Ada!"), row("2", "Bob!"), row("3", "Cy")];
    assert.deepEqual(withWrittenRecords(shown, [row("1", "Ada! (stored)"), idOnly("2")]), [
      row("1", "Ada! (stored)"),
      row("2", "Bob!"),
      row("3", "Cy"),
    ]);
  });

  test("a created record not read back shows the values the create wrote", () => {
    assert.deepEqual(createdRow(idOnly("9"), { name: "New" }), {
      cells: {},
      id: "9",
      values: { name: "New" },
    });
    assert.deepEqual(createdRow(row("9", "New"), {}), row("9", "New"));
  });

  test("a row added by hand shows on top; the rows a paste adds follow the last loaded row, below where it started", () => {
    const pages = [[row("1", "Ada"), row("2", "Bob")], [row("3", "Cy")]];
    const added = [row("4", ""), row("5", "")];
    assert.deepEqual(withCreatedRows(pages, added, "top"), [
      [row("4", ""), row("5", ""), row("1", "Ada"), row("2", "Bob")],
      [row("3", "Cy")],
    ]);
    assert.deepEqual(withCreatedRows(pages, added, "end"), [
      [row("1", "Ada"), row("2", "Bob")],
      [row("3", "Cy"), row("4", ""), row("5", "")],
    ]);
    assert.deepEqual(withCreatedRows([], added, "end"), []);
  });
});
