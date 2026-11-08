import type { RecordRow } from "@repo/contract/crm/value-schema";

/** `rows` with each record a write stored put in place of its row; the others as they are. */
export const withWrittenRecords = (rows: readonly RecordRow[], written: readonly RecordRow[]) => {
  const byId = new Map(written.map((record) => [record.id, record] as const));
  return rows.map((row) => byId.get(row.id) ?? row);
};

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
