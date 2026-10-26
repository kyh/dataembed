/**
 * Keeps a bookkeeping replay (see `write-bookkeeping.ts`) from bringing back a record deleted
 * after the write it replays. A replay's overlay guard (`unchangedSince`) only spares cells that
 * still exist: the rows a later delete removed would be inserted again, and a record that later
 * reuses the id would inherit them (and a backdated event).
 *
 * So a replay first locks its records against delete bookkeeping, which takes the same locks
 * (it then waits out a delete whose bookkeeping is prepared but not committed yet), and leaves out
 * the records a `deleted` event dates after its first attempt started. Both run in our database
 * only: a replay holds a fast bookkeeping slot, which a slow source must never hold.
 */
import { and, eq, gt, inArray, sql } from "@repo/db";
import { recordEvent } from "@repo/db/drizzle-schema";

import type { DbTransaction } from "./db-executor";

/** Records of one object, as bookkeeping names them. */
export interface RecordsOf {
  objectId: string;
  organizationId: string;
  recordIds: readonly string[];
}

/**
 * Takes a lock per record until the transaction `tx` ends, so a replay and a delete's bookkeeping
 * of the same record run one after the other. One statement, in one order of keys: two
 * transactions locking some of the same records can't deadlock. Waits at most the transaction's
 * lock timeout.
 */
export const lockRecordBookkeeping = async (
  tx: DbTransaction,
  { objectId, organizationId, recordIds }: RecordsOf,
) => {
  if (recordIds.length === 0) {
    return;
  }
  // The sorted subquery isn't flattened (it has DISTINCT and ORDER BY), so the locks are taken in
  // its order.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(locked.key) FROM (
  SELECT DISTINCT hashtextextended(${organizationId}::text || ':' || ${objectId}::text || ':' || id, 0) AS key
  FROM jsonb_array_elements_text(${JSON.stringify(recordIds)}::jsonb) AS id
  ORDER BY key
) AS locked`);
};

/**
 * On a replay of a write whose first attempt started at `replayOf` (Postgres text): locks the
 * records (see `lockRecordBookkeeping`), then returns those deleted since, which the replay writes
 * nothing for. On a first attempt (`replayOf` null): none, and nothing is locked.
 */
export const deletedSinceFirstAttempt = async (
  tx: DbTransaction,
  records: RecordsOf,
  replayOf: string | null,
) => {
  const deleted = new Set<string>();
  if (replayOf === null || records.recordIds.length === 0) {
    return deleted;
  }
  await lockRecordBookkeeping(tx, records);
  const rows = await tx
    .select({ recordId: recordEvent.recordId })
    .from(recordEvent)
    .where(
      and(
        eq(recordEvent.organizationId, records.organizationId),
        eq(recordEvent.objectId, records.objectId),
        inArray(recordEvent.recordId, [...records.recordIds]),
        eq(recordEvent.kind, "deleted"),
        gt(recordEvent.createdAt, sql`${replayOf}::timestamptz`),
      ),
    );
  for (const row of rows) {
    deleted.add(row.recordId);
  }
  return deleted;
};
