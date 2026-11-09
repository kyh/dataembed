import { getIsSameJsonValue } from "@repo/datagrid/lib/data-grid-values";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";

type Values = Readonly<Record<string, JsonValue>>;

/** `before` is undefined when the record wasn't loaded. */
export interface OptimisticWrite {
  before: Values | undefined;
  written: Values;
}

export const applyWrite = (values: Values, written: Values) => ({
  ...values,
  ...written,
});

/**
 * Only where the record still shows this save's value: restoring a snapshot of everything would
 * wipe other saves' edits made since.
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
      return previous === undefined ? [] : [[key, previous]];
    }),
  );
};

interface ValuesUpdate {
  recordId: string;
  values: Values;
}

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

export const withWrite = (row: RecordRow, writes: ReadonlyMap<string, OptimisticWrite>) => {
  const write = writes.get(row.id);
  return write ? { ...row, values: applyWrite(row.values, write.written) } : row;
};

export const withoutWrite = (row: RecordRow, writes: ReadonlyMap<string, OptimisticWrite>) => {
  const write = writes.get(row.id);
  return write ? { ...row, values: revertWrite(row.values, write) } : row;
};
