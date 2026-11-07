import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { WrittenRecord } from "@repo/contract/record/record-schema";
import { readBackRow } from "@repo/contract/record/record-schema";

/** `rows` with each record a write read back put in place of its row; the others as they are. */
export const withWrittenRecords = (
  rows: readonly RecordRow[],
  written: readonly WrittenRecord[],
) => {
  const byId = new Map(
    written.flatMap((record) => {
      const row = readBackRow(record);
      return row ? [[row.id, row] as const] : [];
    }),
  );
  return rows.map((row) => byId.get(row.id) ?? row);
};

/**
 * The row a create shows: the record as stored, or (not read back) its id with the values the
 * create wrote, until a refetch brings the rest.
 */
export const createdRow = (
  record: WrittenRecord,
  values: Readonly<Record<string, JsonValue>>,
): RecordRow => readBackRow(record) ?? { cells: {}, id: record.id, values: { ...values } };

/**
 * Where a create's new rows show: on top of the loaded rows (a row added by hand, where the
 * person is looking), or after the last loaded one (the rows a paste adds: it fills the rows
 * below where it started).
 */
export type NewRowsAt = "end" | "top";

/** Each loaded page's rows, with `added` on top of the first page or after the last one. */
export const withCreatedRows = (
  pages: readonly (readonly RecordRow[])[],
  added: readonly RecordRow[],
  at: NewRowsAt,
): RecordRow[][] =>
  pages.map((rows, index) => {
    if (at === "top" && index === 0) {
      return [...added, ...rows];
    }
    if (at === "end" && index === pages.length - 1) {
      return [...rows, ...added];
    }
    return [...rows];
  });
