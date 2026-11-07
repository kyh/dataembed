import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { WrittenRecord } from "@repo/contract/record/record-schema";
import { readBackRow } from "@repo/contract/record/record-schema";

import { createdRow, withCreatedRows, withWrittenRecords } from "./written-records";

const row = (id: string, name: string): RecordRow => ({
  cells: {},
  id,
  values: { id, name },
});
/** What a write returns for a record it read back. */
const stored = (id: string, name: string): WrittenRecord => ({ ...row(id, name), readBack: true });
/** What a write returns for a record it couldn't read back. */
const idOnly = (id: string): WrittenRecord => ({ id, readBack: false });

describe("written records", () => {
  test("a record read back shows as its row; one returned with its id alone shows as nothing", () => {
    assert.deepEqual(readBackRow(stored("1", "Ada")), row("1", "Ada"));
    assert.equal(readBackRow(idOnly("1")), null);
  });

  test("a read-back record replaces its row; one with its id only leaves the row as shown", () => {
    // The rows as shown: both edits already applied optimistically.
    const shown = [row("1", "Ada!"), row("2", "Bob!"), row("3", "Cy")];
    assert.deepEqual(withWrittenRecords(shown, [stored("1", "Ada! (stored)"), idOnly("2")]), [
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
    assert.deepEqual(createdRow(stored("9", "New"), {}), row("9", "New"));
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
