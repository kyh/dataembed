/**
 * Time limits of the transactions we run on data sources (customer databases, and managed sources
 * on ours). Every one is a validated integer: transactions set them in their first statement as
 * literals, never as parameters (see `transaction.ts`); the keepalive settings they share with
 * our own transactions are in `@repo/db/session-limits`.
 */

/** Extra time the client allows beyond `statement_timeout` (connect, queueing, round trips). */
export const DEADLINE_GRACE_MS = 10_000;
/** Longest wait for a row, table or advisory lock in a source transaction. */
export const MAX_LOCK_TIMEOUT_MS = 5000;
export const MIN_STATEMENT_TIMEOUT_MS = 100;
export const MAX_STATEMENT_TIMEOUT_MS = 10 * 60_000;
/**
 * How long a source transaction may sit idle before the server ends it: the longest gap inside
 * one is a write's intent or a prove's `seq` on our database (2 s each), so an orphan (its client
 * gone) holds its locks for at most this long.
 */
export const SOURCE_IDLE_TIMEOUT_MS = 5000;
