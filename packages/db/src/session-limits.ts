/**
 * How a transaction notices that its client is gone, on our database and on customer databases
 * alike: session settings every transaction we run sets in its first statement
 * (`set_config(…, true)`, as literals, never parameters: postgres.js sends a statement with
 * parameters in two halves, and these must hold before any statement that is).
 */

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
/**
 * How long a transaction of ours (`db.transaction`) may sit idle before the server ends it: an
 * orphan whose client is gone behind a proxy that keeps the server's side open (where keepalives
 * reach the proxy, not us) holds its locks at most this long. The longest wait inside one is the
 * DDL of a managed table, run on another connection, whose lock waits are bounded by 5 s; one
 * that takes longer fails whole (its DDL is undone).
 */
const TRANSACTION_IDLE_TIMEOUT_MS = 10_000;

/**
 * `set_config` of `name` to `value` for the current transaction only, as a literal (`value` is
 * one of our own settings, never input).
 */
export const localSetting = (name: string, value: string | number) =>
  `set_config('${name}', '${String(value)}', true)`;

/**
 * The settings that notice a client is gone, the same on our database and on customer ones:
 * `tcp_user_timeout` and the keepalives.
 */
export const LIVENESS_SETTINGS: readonly (readonly [name: string, value: number])[] = [
  ["tcp_user_timeout", TCP_USER_TIMEOUT_MS],
  ["tcp_keepalives_idle", KEEPALIVES.idleS],
  ["tcp_keepalives_interval", KEEPALIVES.intervalS],
  ["tcp_keepalives_count", KEEPALIVES.count],
];

/** The first statement of every `db.transaction` (see `drizzle-client.ts`): the idle timeout and `LIVENESS_SETTINGS`. */
export const TRANSACTION_SETTINGS = `SELECT ${[
  localSetting("idle_in_transaction_session_timeout", TRANSACTION_IDLE_TIMEOUT_MS),
  ...LIVENESS_SETTINGS.map(([name, value]) => localSetting(name, value)),
].join(", ")}`;
