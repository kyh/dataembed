import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { MAX_IMPORT_ROWS } from "@repo/contract/record/import-schema";

import { batchesOf } from "./use-import-batches";

const rowsOf = (count: number): JsonObject[] =>
  Array.from({ length: count }, (_, index) => ({ name: `Row ${index}` }));

describe("batchesOf", () => {
  test("cuts the rows at MAX_IMPORT_ROWS, in order, each batch with its offset", () => {
    const rows = rowsOf(MAX_IMPORT_ROWS * 2 + 1);
    const batches = batchesOf(rows);
    assert.deepEqual(
      batches.map((batch) => [batch.offset, batch.rows.length]),
      [
        [0, MAX_IMPORT_ROWS],
        [MAX_IMPORT_ROWS, MAX_IMPORT_ROWS],
        [MAX_IMPORT_ROWS * 2, 1],
      ],
    );
    assert.deepEqual(
      batches.flatMap((batch) => batch.rows),
      rows,
    );
  });

  test("cuts a batch before the row that would take it past the bytes", () => {
    const rows = rowsOf(5);
    const rowBytes = JSON.stringify(rows[0]).length + 1;
    assert.deepEqual(
      batchesOf(rows, rowBytes * 2).map((batch) => [batch.offset, batch.rows.length]),
      [
        [0, 2],
        [2, 2],
        [4, 1],
      ],
    );
  });

  test("keeps a row bigger than the bytes in a batch of its own, and makes none of no rows", () => {
    const big = { notes: "x".repeat(100) };
    assert.deepEqual(
      batchesOf([{ name: "a" }, big, { name: "b" }], 50).map((batch) => batch.rows),
      [[{ name: "a" }], [big], [{ name: "b" }]],
    );
    assert.deepEqual(batchesOf([]), []);
  });
});
