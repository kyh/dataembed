/**
 * Time limits of the transactions we run on data sources (customer databases, and managed sources
 * on ours). Every one is a validated integer: transactions set them in their first statement as
 * literals, never as parameters (see `transaction.ts`).
 */

/** Extra time the client allows beyond `statement_timeout` (connect, queueing, round trips). */
export const DEADLINE_GRACE_MS = 10_000;
/** Longest wait for a row, table or advisory lock in a source transaction. */
export const MAX_LOCK_TIMEOUT_MS = 5000;
export const MIN_STATEMENT_TIMEOUT_MS = 100;
export const MAX_STATEMENT_TIMEOUT_MS = 10 * 60_000;
/**
 * How long a source transaction may sit idle before the server ends it: nothing of ours runs
 * between its statements, so an orphan (its client gone) holds its locks for at most this long.
 */
export const SOURCE_IDLE_TIMEOUT_MS = 5000;

/**
 * How long the server keeps sending to a client that stopped acknowledging (Linux): ends an
 * orphan blocked writing its reply to a peer that is gone, where no timeout fires.
 */
const TCP_USER_TIMEOUT_MS = 4000;
/**
 * Keepalive probes from the server while a transaction is open (idle seconds, interval, count):
 * with `tcp_user_timeout`, they end an orphan waiting on a peer that is gone (our host died, or
 * the network between us broke) within about 4 s, even with nothing left to acknowledge.
 */
const KEEPALIVES = { count: 2, idleS: 2, intervalS: 1 } as const;

/** The settings that notice a client is gone: `tcp_user_timeout` and the keepalives. */
export const LIVENESS_SETTINGS: readonly (readonly [name: string, value: number])[] = [
  ["tcp_user_timeout", TCP_USER_TIMEOUT_MS],
  ["tcp_keepalives_idle", KEEPALIVES.idleS],
  ["tcp_keepalives_interval", KEEPALIVES.intervalS],
  ["tcp_keepalives_count", KEEPALIVES.count],
];

/**
 * `set_config` of `name` to `value` for the current transaction only, as a literal (`value` is
 * one of our own settings, never input).
 */
export const localSetting = (name: string, value: string | number) =>
  `set_config('${name}', '${String(value)}', true)`;
