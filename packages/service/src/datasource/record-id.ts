/**
 * Record ids: the canonical text of a row's key. A single-column key is the value's text as
 * Postgres prints it (`col::text`, e.g. `"42"` or a uuid); a composite key is a JSON array of
 * those texts (`["7","2024-01-01"]`). The Postgres reader and writer select every key column as
 * `::text` and compare ids by casting them back to the column type, so the round trip is exact.
 */
import { z } from "zod";

import { validationError } from "./errors";

/** Generous cap on an id's length; real keys are far shorter. */
export const MAX_RECORD_ID_LENGTH = 4096;

/**
 * Longest id (in UTF-8 bytes) a record can be written under: our indexes on `record_id` (overlay
 * values, timeline events) refuse entries near 2.7 kB. Longer ids still read; writes refuse them.
 */
const MAX_RECORD_ID_BYTES = 2048;

/** Whether records can be written under `id` (see `MAX_RECORD_ID_BYTES`). */
export const isWritableRecordId = (id: string) =>
  Buffer.byteLength(id, "utf-8") <= MAX_RECORD_ID_BYTES;

/** Throws a validation error for an id records can't be written under. */
export const assertWritableRecordId = (id: string) => {
  if (!isWritableRecordId(id)) {
    throw validationError(`Record id is too long to write to (over ${MAX_RECORD_ID_BYTES} bytes).`);
  }
};

type RecordKeyValue = string | number | boolean | null;

const keyPartText = (value: RecordKeyValue) => {
  if (value === null) {
    throw validationError("Record keys cannot contain NULL.");
  }
  return String(value);
};

/** Encodes key values (in key-column order) into a record id. */
export const encodeRecordId = (keyValues: readonly RecordKeyValue[]) => {
  const [first] = keyValues;
  if (first === undefined) {
    throw validationError("A record id needs at least one key value.");
  }
  const id =
    keyValues.length === 1 ? keyPartText(first) : JSON.stringify(keyValues.map(keyPartText));
  if (id.length > MAX_RECORD_ID_LENGTH) {
    throw validationError("Record key is too long.");
  }
  return id;
};

const compositeIdSchema = z.array(z.string());

const parseComposite = (id: string) => {
  try {
    const parsed = compositeIdSchema.safeParse(JSON.parse(id));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

/**
 * Decodes a record id into its key texts, one per key column. Throws a validation error for an
 * id that does not fit the key (wrong arity, not a JSON array of strings, too long).
 */
export const decodeRecordId = (id: string, keyColumnCount: number) => {
  if (!Number.isInteger(keyColumnCount) || keyColumnCount < 1) {
    throw validationError("This object has no key, so its records have no ids.");
  }
  if (id.length > MAX_RECORD_ID_LENGTH) {
    throw validationError("Record id is too long.");
  }
  if (keyColumnCount === 1) {
    return [id];
  }
  const parts = parseComposite(id);
  if (!parts || parts.length !== keyColumnCount) {
    throw validationError(`Invalid record id: expected a JSON array of ${keyColumnCount} keys.`);
  }
  return parts;
};
