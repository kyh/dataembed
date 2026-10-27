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
export const TCP_USER_TIMEOUT_MS = 4000;
/**
 * Keepalive probes from the server while a transaction is open (idle seconds, interval, count):
 * with `tcp_user_timeout`, they end an orphan waiting on a peer that is gone (our host died, or
 * the network between us broke) within about 4 s, even with nothing left to acknowledge.
 */
export const KEEPALIVES = { count: 2, idleS: 2, intervalS: 1 } as const;
/**
 * How long a transaction of ours (`db.transaction`) may sit idle before the server ends it: an
 * orphan whose client is gone behind a proxy that keeps the server's side open (where keepalives
 * reach the proxy, not us) holds its locks at most this long. The longest wait inside one is the
 * DDL of a managed table, run on another connection, whose lock waits are bounded by 5 s; one
 * that takes longer fails whole (its DDL is undone).
 */
export const TRANSACTION_IDLE_TIMEOUT_MS = 10_000;

/** `set_config` of `name` to `value` for the current transaction only. */
const local = (name: string, value: number) => `set_config('${name}', '${value}', true)`;

/**
 * The first statement of every `db.transaction` (see `drizzle-client.ts`): the idle timeout,
 * `tcp_user_timeout` and keepalives.
 */
export const TRANSACTION_SETTINGS = `SELECT ${[
  local("idle_in_transaction_session_timeout", TRANSACTION_IDLE_TIMEOUT_MS),
  local("tcp_user_timeout", TCP_USER_TIMEOUT_MS),
  local("tcp_keepalives_idle", KEEPALIVES.idleS),
  local("tcp_keepalives_interval", KEEPALIVES.intervalS),
  local("tcp_keepalives_count", KEEPALIVES.count),
].join(", ")}`;
