// A record id is the key's text as Postgres prints it (a JSON array of texts for a composite key);
// ids are compared by casting back to the column type, so the round trip is exact.
import { z } from "zod";

import { validationError } from "./errors";

export const MAX_RECORD_ID_LENGTH = 4096;

/** Our `record_id` index refuses entries near 2.7 kB; longer ids still read, writes refuse them. */
const MAX_RECORD_ID_BYTES = 2048;

export const isWritableRecordId = (id: string) =>
  Buffer.byteLength(id, "utf-8") <= MAX_RECORD_ID_BYTES;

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
