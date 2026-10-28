import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";

/**
 * Whether a write returned its record as stored. A write returns only the record's id (no
 * values) when it couldn't read the record back: the read failed or took too long (our database
 * slow or down after the change was saved). Such a record replaces nothing on screen (it would
 * blank every field); the caller keeps what it shows and lets a refetch bring the stored values.
 */
export const isReadBack = (record: RecordRow) => Object.keys(record.values).length > 0;

/** `rows` with each record a write read back put in place of its row; the others as they are. */
export const withWrittenRecords = (rows: readonly RecordRow[], written: readonly RecordRow[]) => {
  const byId = new Map(written.filter(isReadBack).map((record) => [record.id, record]));
  return rows.map((row) => byId.get(row.id) ?? row);
};

/**
 * The row a create shows: the record as stored, or (not read back) its id with the values the
 * create wrote, until a refetch brings the rest.
 */
export const createdRow = (
  record: RecordRow,
  values: Readonly<Record<string, JsonValue>>,
): RecordRow => (isReadBack(record) ? record : { ...record, values: { ...values } });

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
