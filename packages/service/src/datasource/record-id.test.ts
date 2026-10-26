import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { DataSourceError } from "./errors";
import {
  assertWritableRecordId,
  decodeRecordId,
  encodeRecordId,
  isWritableRecordId,
  MAX_RECORD_ID_BYTES,
  MAX_RECORD_ID_LENGTH,
} from "./record-id";

const isValidationError = (error: Error) =>
  error instanceof DataSourceError && error.code === "validation";

describe("record ids", () => {
  test("a single-column key is the value's text", () => {
    assert.equal(encodeRecordId([42]), "42");
    assert.equal(
      encodeRecordId(["0b6f3d1e-6a4b-4b1e-9f43-6f1c2f2d9a10"]),
      "0b6f3d1e-6a4b-4b1e-9f43-6f1c2f2d9a10",
    );
    assert.equal(encodeRecordId([true]), "true");
    assert.deepEqual(decodeRecordId("42", 1), ["42"]);
  });

  test("a composite key is a JSON array of texts", () => {
    assert.equal(encodeRecordId([7, "2024-01-01"]), '["7","2024-01-01"]');
    assert.deepEqual(decodeRecordId('["7","2024-01-01"]', 2), ["7", "2024-01-01"]);
  });

  test("round-trips awkward values", () => {
    const cases: string[][] = [
      ['["not","an","array"]'],
      ["", "x"],
      ['a"b', "c\\d", "é,🔑"],
      ["[", "]"],
    ];
    for (const parts of cases) {
      assert.deepEqual(decodeRecordId(encodeRecordId(parts), parts.length), parts);
    }
  });

  test("a single-column id is taken verbatim, even when it looks like JSON", () => {
    assert.deepEqual(decodeRecordId('["a","b"]', 1), ['["a","b"]']);
  });

  test("rejects ids that do not fit the key", () => {
    for (const [id, count] of [
      ["42", 2],
      ['["1"]', 2],
      ['["1","2","3"]', 2],
      ['["1",2]', 2],
      ["{}", 2],
      ["not json", 2],
    ] as const) {
      assert.throws(() => decodeRecordId(id, count), isValidationError);
    }
    assert.throws(() => decodeRecordId("1", 0), isValidationError);
    assert.throws(() => decodeRecordId("x".repeat(MAX_RECORD_ID_LENGTH + 1), 1), isValidationError);
  });

  test("rejects NULL and empty keys", () => {
    assert.throws(() => encodeRecordId([null]), isValidationError);
    assert.throws(() => encodeRecordId(["a", null]), isValidationError);
    assert.throws(() => encodeRecordId([]), isValidationError);
  });

  test("records are written under ids of at most 2048 UTF-8 bytes", () => {
    assert.equal(MAX_RECORD_ID_BYTES, 2048);
    assert.equal(isWritableRecordId("x".repeat(2048)), true);
    assert.equal(isWritableRecordId("x".repeat(2049)), false);
    // Bytes, not characters: 1024 two-byte letters fit, 1025 don't.
    assert.equal(isWritableRecordId("é".repeat(1024)), true);
    assert.equal(isWritableRecordId("é".repeat(1025)), false);
    assert.throws(() => assertWritableRecordId("🔑".repeat(513)), isValidationError);
    assert.doesNotThrow(() => assertWritableRecordId("🔑".repeat(512)));
  });
});
