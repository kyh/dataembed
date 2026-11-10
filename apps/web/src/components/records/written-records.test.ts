import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { RecordRow } from "@repo/contract/crm/value-schema";

import { withCreatedRows } from "./written-records";

const row = (id: string, name: string): RecordRow => ({
  id,
  values: { id, name },
});
describe("written records", () => {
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
