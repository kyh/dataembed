import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";

type Values = Readonly<Record<string, JsonValue>>;

/**
 * One save's optimistic change to one record, to undo field by field if the save fails: the
 * values it wrote, and those the record showed when it started (undefined when not loaded).
 */
export interface OptimisticWrite {
  before: Values | undefined;
  written: Values;
}

/** The values with a save's written over them: what shows at once, before the server answers. */
export const applyWrite = (values: Values, written: Values) => ({
  ...values,
  ...written,
});

/**
 * Undoes one failed save while other saves to the same record are in flight (or done). Each
 * field it wrote goes back to what it held before that save started — but only where the record
 * still shows this save's value: a field another save has changed since keeps that save's value,
 * and fields this save never touched are left alone. Restoring a snapshot of everything instead
 * would wipe the other saves' edits.
 */
export const revertWrite = (
  current: Values,
  { before, written }: OptimisticWrite,
): Record<string, JsonValue> => {
  const undone = (key: string, value: JsonValue) =>
    key in written && getIsSameJsonValue(value, written[key]);
  return Object.fromEntries(
    Object.entries(current).flatMap(([key, value]): [string, JsonValue][] => {
      if (!undone(key, value)) {
        return [[key, value]];
      }
      const previous = before?.[key];
      // A field that had no value before the save goes back to having none.
      return previous === undefined ? [] : [[key, previous]];
    }),
  );
};

/** What a save writes to one record. */
interface ValuesUpdate {
  recordId: string;
  values: Values;
}

/** The write a save of `updates` makes to each of `rows` it touches, by record id. */
export const writesOver = (
  rows: Iterable<RecordRow>,
  updates: readonly ValuesUpdate[],
): ReadonlyMap<string, OptimisticWrite> => {
  const byId = new Map(updates.map((update) => [update.recordId, update.values]));
  const writes = new Map<string, OptimisticWrite>();
  for (const row of rows) {
    const written = byId.get(row.id);
    if (written) {
      writes.set(row.id, { before: row.values, written });
    }
  }
  return writes;
};

/** A row with its record's write shown; any other row as it is. */
export const withWrite = (row: RecordRow, writes: ReadonlyMap<string, OptimisticWrite>) => {
  const write = writes.get(row.id);
  return write ? { ...row, values: applyWrite(row.values, write.written) } : row;
};

/** A row with its record's failed write undone (`revertWrite`); any other row as it is. */
export const withoutWrite = (row: RecordRow, writes: ReadonlyMap<string, OptimisticWrite>) => {
  const write = writes.get(row.id);
  return write ? { ...row, values: revertWrite(row.values, write) } : row;
};
