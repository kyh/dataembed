// Transactions set these in their first statement as literals, never parameters (`transaction.ts`).

/** Extra time the client allows beyond `statement_timeout` (connect, queueing, round trips). */
export const DEADLINE_GRACE_MS = 10_000;
export const MAX_LOCK_TIMEOUT_MS = 5000;
export const MIN_STATEMENT_TIMEOUT_MS = 100;
export const MAX_STATEMENT_TIMEOUT_MS = 10 * 60_000;
/** A source's record reads and writes. */
export const STATEMENT_TIMEOUT_MS = 15_000;
/** A schema change, which may wait for a table's lock. */
export const DDL_STATEMENT_TIMEOUT_MS = 30_000;
/** The most a query in the SQL console may run. */
export const SQL_STATEMENT_TIMEOUT_MS = 30_000;
/** Nothing of ours runs between its statements, so an orphan holds its locks at most this long. */
const SOURCE_IDLE_TIMEOUT_MS = 5000;

/** Ends an orphan blocked writing to a peer that's gone, where no timeout fires (Linux). */
const TCP_USER_TIMEOUT_MS = 4000;
/** With `tcp_user_timeout`, ends an orphan waiting on a gone peer within about 4 s. */
const KEEPALIVES = { count: 2, idleS: 2, intervalS: 1 } as const;

const LIVENESS_SETTINGS: readonly (readonly [name: string, value: number])[] = [
  ["tcp_user_timeout", TCP_USER_TIMEOUT_MS],
  ["tcp_keepalives_idle", KEEPALIVES.idleS],
  ["tcp_keepalives_interval", KEEPALIVES.intervalS],
  ["tcp_keepalives_count", KEEPALIVES.count],
];

/** What every transaction on a source runs under: its timeouts, liveness, and how dates read. */
export const sessionSettings = (timeouts: {
  lockTimeoutMs: number;
  statementTimeoutMs: number;
}): (readonly [name: string, value: string | number])[] => [
  ["statement_timeout", timeouts.statementTimeoutMs],
  ["lock_timeout", timeouts.lockTimeoutMs],
  ["idle_in_transaction_session_timeout", SOURCE_IDLE_TIMEOUT_MS],
  ...LIVENESS_SETTINGS,
  ["TimeZone", "UTC"],
  ["DateStyle", "ISO, YMD"],
];

/** As a literal: `value` is one of our own settings, never input. */
export const localSetting = (name: string, value: string | number) =>
  `set_config('${name}', '${String(value)}', true)`;
