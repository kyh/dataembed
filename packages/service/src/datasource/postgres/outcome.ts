/**
 * What became of a transaction whose client lost track of it: a COMMIT whose reply never came
 * (the connection broke, or our deadline fired while it was on its way), on a customer's database
 * or on ours, one way for both. Everything here runs on a dedicated connection
 * (`withSideConnection`), never on the pool the transaction ran in: a connection failure may have
 * ended that pool, or left queries queued behind a dead connection there.
 *
 * - `endSession` ends the transaction's backend from that connection (`pg_terminate_backend`,
 *   matched by pid and transaction start, so nothing else is ended: not that backend's next
 *   transaction behind a pooler). A COMMIT already being applied completes first; an idle
 *   transaction is aborted at once.
 * - `commitStatus` then reads the transaction's outcome, `txid_status(xid)`, with the server's
 *   identity (`identityOf`) and whether it is in recovery, all in one statement, so they come
 *   from one server even behind a pooler. A status is only trusted from the server, and the
 *   history, the transaction ran on: never from another server (a re-pointed name, a restore
 *   into a new cluster), from another timeline (a promoted replica, a point-in-time restore:
 *   commits after the fork are gone there and their transaction ids may be reused), from a
 *   server that never assigned the id (restored to before it), or from a replica that may lag.
 * - `resolveCommit` does both, polling the status until it is final or its budget
 *   (`RESOLVE_BUDGET_MS`, ending the session included) ran out (the server can't be reached or
 *   answer): then the outcome is unknown.
 *
 * A server's identity is its system identifier (`pg_control_system()`) and the timeline it writes
 * WAL on (the first 8 hex digits of `pg_walfile_name(pg_current_wal_insert_lsn())`). Both are
 * executable by PUBLIC on PostgreSQL 12–17, but a role may not run one (EXECUTE revoked) or a
 * server may not support it, and PostgreSQL checks EXECUTE before it runs a statement, whatever
 * branch would call the function: a statement naming one the role can't run fails outright. So
 * which parts a role reads is probed once per pool (`readableIdentity`, each part in a statement
 * of its own), and statements read only those; a server in recovery reads no timeline. The
 * identity is what is left: the endpoint for the system identifier, nothing for the timeline (a
 * failover is then told apart only when it changes the system identifier or the endpoint). A
 * part refused after the probe (EXECUTE revoked since) fails that statement before it did
 * anything; it is probed again and run once more (`withIdentity`). The timeline comes from the
 * WAL insert position, not from `pg_control_checkpoint()`, whose timeline stays the old one until
 * the first checkpoint after a promotion completes (a spread checkpoint: minutes), exactly when a
 * resolution reads it.
 *
 * Statements here carry no parameters (their values are validated and written as literals): a
 * statement with parameters is sent in two halves, and one cut between them leaves a backend no
 * timeout ends.
 */
import { setTimeout as delay } from "node:timers/promises";

import postgres from "postgres";
import { z } from "zod";

import type { DataSourceSql, SideTarget } from "../pool-cache";
import { endpointOf, withSideConnection } from "../pool-cache";
import { withDeadline } from "./deadline";

/** How long ending a lost or abandoned transaction on the server may take. */
const END_SESSION_DEADLINE_MS = 2000;
/**
 * How long `resolveCommit` takes at most: ending the session (`END_SESSION_DEADLINE_MS`), then
 * polling its status for the rest.
 */
export const RESOLVE_BUDGET_MS = 7000;
/** Longest single status read (a try of the budget). */
const STATUS_TRY_MS = 2000;
/** Pause between status reads while the transaction is still finishing. */
const POLL_PAUSE_MS = 100;
/**
 * Server error classes that say nothing of the statement itself (connection, resources, operator
 * intervention, system or internal errors): it may work another time, and a COMMIT failing with
 * one may have committed.
 */
const TRANSIENT_ERROR_CLASSES: ReadonlySet<string> = new Set(["08", "53", "57", "58", "XX"]);

/** The parts of a server's identity (see the module comment), each a parameterless expression. */
const IDENTITY_PARTS = {
  /**
   * Its system identifier: tells clusters apart where the endpoint doesn't (a switchover, a
   * restore or DNS moved under one name), and survives a re-pointing to the same cluster through
   * a pooler.
   */
  system: "(SELECT system_identifier::text FROM pg_catalog.pg_control_system())",
  /**
   * The timeline it writes WAL on (8 hex digits), NULL in recovery: a promoted replica, and a
   * server restored to a point in time, start a new one.
   */
  timeline:
    "CASE WHEN pg_catalog.pg_is_in_recovery() THEN NULL ELSE substr(pg_catalog.pg_walfile_name(pg_catalog.pg_current_wal_insert_lsn()), 1, 8) END",
} as const;

type IdentityPart = keyof typeof IDENTITY_PARTS;

/** Which identity parts a role reads on its server (`readableIdentity`). */
export type ReadableIdentity = Readonly<Record<IdentityPart, boolean>>;

/**
 * The server's identity as columns of a statement (`"system"`, `"timeline"`; parameterless,
 * NULL for a part the role can't read): read with what it identifies, so both come from one
 * server. `identityOf` turns them into text.
 */
export const identityColumns = (readable: ReadableIdentity): [string, string][] =>
  (["system", "timeline"] as const).map((part) => [
    part,
    readable[part] ? IDENTITY_PARTS[part] : "NULL::text",
  ]);

/** `identityColumns` as a target list. */
export const identitySql = (readable: ReadableIdentity) =>
  identityColumns(readable)
    .map(([alias, expression]) => `${expression} AS "${alias}"`)
    .join(", ");

/** Longest probe of one identity part, unless the caller has less time. */
const PROBE_TRY_MS = 2000;

/**
 * Whether `expression` (an identity part) reads on `sql`'s server: run in a statement of its own.
 * A server error that says the statement can't work there (a refused or missing function, one
 * not supported: anything but a transient class, `TRANSIENT_ERROR_CLASSES`) means it doesn't;
 * any other failure rejects (the probe is tried again next time).
 */
const reads = async (sql: DataSourceSql, expression: string, timeoutMs: number) => {
  const reading = sql.unsafe(`SELECT ${expression} AS "part"`);
  try {
    await withDeadline(reading, timeoutMs, () => {
      reading.cancel();
    });
    return true;
  } catch (error) {
    if (
      error instanceof postgres.PostgresError &&
      !TRANSIENT_ERROR_CLASSES.has(error.code.slice(0, 2))
    ) {
      return false;
    }
    throw error;
  }
};

const probes = new WeakMap<DataSourceSql, Promise<ReadableIdentity>>();

/**
 * Probes which identity parts `sql`'s role reads, one after the other, within `timeoutMs`: a
 * connection that can't be made fails the first read, and leaves no second one queued for the
 * pool to connect again for, a backoff later (a second connect to a server that just refused
 * one). A dedicated connection runs them one after the other anyway. A probe that failed is
 * forgotten.
 */
const probeIdentity = async (sql: DataSourceSql, timeoutMs: number): Promise<ReadableIdentity> => {
  const deadline = Date.now() + timeoutMs;
  try {
    const system = await reads(sql, IDENTITY_PARTS.system, timeoutMs);
    const timeline = await reads(sql, IDENTITY_PARTS.timeline, Math.max(1, deadline - Date.now()));
    return { system, timeline };
  } catch (error) {
    probes.delete(sql);
    throw error;
  }
};

/**
 * Which identity parts `sql`'s role reads on its server (see the module comment), probed once
 * per pool (or dedicated connection), within `timeoutMs`, and remembered; a probe that
 * failed is forgotten, so the next call probes again.
 */
const readableIdentity = (sql: DataSourceSql, timeoutMs: number) => {
  const known = probes.get(sql);
  if (known) {
    return known;
  }
  const probe = probeIdentity(sql, timeoutMs);
  probes.set(sql, probe);
  return probe;
};

/** The functions the identity parts call, as a server names them when it refuses one. */
const IDENTITY_FUNCTIONS = /\b(?:pg_control_system|pg_walfile_name|pg_current_wal_insert_lsn)\b/u;

/** Whether a failure is the server refusing a function an identity part calls. */
const refusesIdentity = (cause: unknown) => {
  for (let current = cause, depth = 0; current instanceof Error && depth < 10; depth += 1) {
    if (current instanceof postgres.PostgresError) {
      return (
        (current.code === "42501" || current.code === "42883") &&
        IDENTITY_FUNCTIONS.test(current.message)
      );
    }
    current = current.cause === current ? undefined : current.cause;
  }
  return false;
};

/**
 * Runs `work` with the identity parts `sql`'s role reads (`readableIdentity`, probed within
 * `probeMs`); once more, probed afresh, when the server refused a part the probe found readable
 * (EXECUTE revoked since: the statement naming it failed before it did anything).
 */
export const withIdentity = async <T>(
  sql: DataSourceSql,
  work: (readable: ReadableIdentity) => Promise<T>,
  probeMs = PROBE_TRY_MS,
) => {
  const readable = await readableIdentity(sql, probeMs);
  try {
    return await work(readable);
  } catch (error) {
    if (!refusesIdentity(error)) {
      throw error;
    }
    probes.delete(sql);
    return await work(await readableIdentity(sql, probeMs));
  }
};

const timelineSchema = z.string().regex(/^[0-9A-F]{8}$/iu);

/**
 * A server's identity (see the module comment): `sys:<system identifier>`, else its endpoint
 * (`endpointOf`), then `/tl:<timeline>` when it was read.
 */
export const identityOf = (
  server: { system?: string | null; timeline?: string | null } | undefined,
  endpoint: string,
) => {
  const base = server?.system ? `sys:${server.system}` : endpoint;
  const timeline = timelineSchema.safeParse(server?.timeline);
  return timeline.success ? `${base}/tl:${Number.parseInt(timeline.data, 16)}` : base;
};

/**
 * Keeps a transaction's COMMIT durable where it is acknowledged (a parameterless expression for
 * its first statement): a session running `synchronous_commit = off` would acknowledge a COMMIT a
 * crash can lose, and then reuse its transaction id, which no identity tells apart. Raised to
 * `local` only from `off`, so a stronger setting (waiting for a synchronous standby) stays.
 */
export const DURABLE_COMMIT_SQL = `CASE WHEN current_setting('synchronous_commit') = 'off' THEN set_config('synchronous_commit', 'local', true) END`;

/** The server session a transaction runs in: its backend, and when the transaction began. */
export interface ServerSession {
  pid: string;
  /** UTC, microseconds: `YYYY-MM-DDTHH:MM:SS.ffffffZ`. */
  startedAt: string;
}

/** A transaction as `txid_status` knows it, and the server it ran on. */
export interface TransactionId {
  identity: string;
  /** `txid_current()`: epoch-qualified, decimal. */
  xid: string;
}

/** SQL that reads a session's start as `ServerSession.startedAt` does. */
export const utcMicros = (expression: string) =>
  `to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const pidSchema = z.string().regex(/^\d{1,10}$/u);
const startSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u);
const xidSchema = z.string().regex(/^\d{1,20}$/u);

/** The session a first statement reported (`pid`, `started`), validated for use as literals. */
export const sessionOf = (row: { pid?: string | null; started?: string | null } | undefined) => {
  const pid = pidSchema.safeParse(row?.pid);
  const startedAt = startSchema.safeParse(row?.started);
  return pid.success && startedAt.success ? { pid: pid.data, startedAt: startedAt.data } : null;
};

/** Whether `xid` is a transaction id `txid_current()` can have returned. */
export const isTransactionXid = (xid: string | null | undefined): xid is string =>
  xidSchema.safeParse(xid).success;

/**
 * Ends a transaction's session on the server (see the module comment) from `sql`, a dedicated
 * connection, within `timeoutMs`. Best effort: never rejects (a role that may not end it leaves
 * it to its own idle timeout).
 */
export const endSession = async (
  sql: DataSourceSql,
  session: ServerSession,
  timeoutMs = END_SESSION_DEADLINE_MS,
) => {
  const ending = sql.unsafe(
    `SELECT pg_terminate_backend(pid)::text AS "ended" FROM pg_catalog.pg_stat_activity WHERE pid = ${pidSchema.parse(session.pid)} AND xact_start = '${startSchema.parse(session.startedAt)}'::timestamptz`,
  );
  try {
    await withDeadline(ending, timeoutMs, () => {
      ending.cancel();
    });
  } catch (error) {
    console.warn("[data source] couldn't end an abandoned transaction on the server", error);
  }
};

/** Ends a transaction's session (`endSession`) from a dedicated connection to `target`. */
export const endSessionOn = async (target: SideTarget, session: ServerSession) => {
  try {
    await withSideConnection(target, (sql) => endSession(sql, session));
  } catch (error) {
    console.warn("[data source] couldn't reach the server to end an abandoned transaction", error);
  }
};

/** SQLSTATE `txid_status` raises for a transaction id the server hasn't assigned. */
const XID_IN_THE_FUTURE = "22023";

/**
 * What one status read found, and on which server (`identity`, see `identityOf`):
 * - `committed`, `aborted`: final;
 * - `in progress`: the transaction hasn't ended;
 * - `retry`: read from a server in recovery (a replica may lag behind the primary);
 * - `forgotten`: older than the server's commit-log horizon, it no longer knows;
 * - `unassigned`: the server never assigned the id, so its history doesn't hold the transaction
 *   (it was restored to before it, or failed over to a replica that never saw it). The statement
 *   failed, so no identity was read.
 */
export type CommitAnswer =
  | {
      identity: string;
      status: "aborted" | "committed" | "forgotten" | "in progress" | "retry";
    }
  | { identity: null; status: "unassigned" };

const statusRowSchema = z.object({
  recovery: z.boolean(),
  status: z.enum(["committed", "aborted", "in progress"]).nullable(),
  system: z.string().nullable(),
  timeline: z.string().nullable(),
});

/**
 * Reads `xid`'s status once on `sql` (a dedicated connection), with the server's identity and
 * recovery state, in one statement (see the module comment): the recovery state is read once
 * (a fenced subquery), and `txid_status` asked only when the server isn't in recovery, so an id a
 * lagging replica hasn't seen yet reads `retry`, and one a primary never assigned `unassigned`.
 * Rejects when the server can't be reached or doesn't answer within `timeoutMs`.
 */
export const commitStatus = async (
  sql: DataSourceSql,
  xid: string,
  endpoint: string,
  timeoutMs = STATUS_TRY_MS,
): Promise<CommitAnswer> => {
  const id = `${xidSchema.parse(xid)}::bigint`;
  // The identity probe (once per connection) and the read share `timeoutMs`.
  const deadline = Date.now() + timeoutMs;
  let rows: postgres.Row[];
  try {
    rows = await withIdentity(
      sql,
      (readable) => {
        const reading = sql.unsafe(
          `SELECT server.recovery AS "recovery", CASE WHEN server.recovery THEN NULL ELSE txid_status(${id}) END AS "status", ${identitySql(readable)} FROM (SELECT pg_catalog.pg_is_in_recovery() AS recovery OFFSET 0) AS server`,
        );
        return withDeadline(reading, Math.max(1, deadline - Date.now()), () => {
          reading.cancel();
        });
      },
      timeoutMs,
    );
  } catch (error) {
    if (error instanceof postgres.PostgresError && error.code === XID_IN_THE_FUTURE) {
      return { identity: null, status: "unassigned" };
    }
    throw error;
  }
  const read = statusRowSchema.parse(rows[0]);
  const identity = identityOf(read, endpoint);
  if (read.recovery) {
    return { identity, status: "retry" };
  }
  return { identity, status: read.status ?? "forgotten" };
};

/**
 * What a status read says of a transaction that ran on `identity` (its server and history), as
 * far as it can be trusted (see the module comment): final (`committed`, `aborted`), not yet
 * (`in progress`, `retry`), or `unknowable`, and why.
 */
type TrustedStatus =
  | { status: "aborted" | "committed" | "in progress" | "retry" }
  | { status: "unknowable"; why: string };

/** `answer` as far as it can be trusted for a transaction that ran on `identity`. */
export const trustedStatus = (answer: CommitAnswer, identity: string): TrustedStatus => {
  if (answer.status === "unassigned") {
    return {
      status: "unknowable",
      why: "the server never assigned its transaction id: it was restored to an earlier point, or failed over to a server that never saw it",
    };
  }
  // A server in recovery reads no timeline: its answer (only ever retried) is checked against
  // the server part alone, so a replica of the transaction's server is waited for, not given up on.
  const sameServer =
    answer.status === "retry"
      ? identity === answer.identity || identity.startsWith(`${answer.identity}/tl:`)
      : identity === answer.identity;
  if (!sameServer) {
    return {
      status: "unknowable",
      why: `the server now answers from another server or timeline (${answer.identity}; the transaction ran on ${identity}): it was re-pointed, restored or failed over`,
    };
  }
  if (answer.status === "forgotten") {
    return {
      status: "unknowable",
      why: "the server no longer remembers its transaction (older than its commit-log horizon)",
    };
  }
  return { status: answer.status };
};

/**
 * Whether a COMMIT's failure leaves its outcome open: a lost connection, our deadline, or a
 * server error of a class that doesn't say the transaction rolled back (connection, resources,
 * operator intervention, system or internal errors; looked for in the error and what it wraps).
 * Any other server error (a deferred constraint, a serialization failure) rolled it back.
 */
export const isAmbiguousCommitFailure = (cause: unknown) => {
  for (let current = cause, depth = 0; current instanceof Error && depth < 10; depth += 1) {
    if (current instanceof postgres.PostgresError) {
      return TRANSIENT_ERROR_CLASSES.has(current.code.slice(0, 2));
    }
    current = current.cause === current ? undefined : current.cause;
  }
  return true;
};

/** A COMMIT's outcome, as far as `resolveCommit` could learn it (`why` it couldn't). */
type CommitOutcome =
  | { status: "aborted" }
  | { status: "committed" }
  | { status: "unknown"; why: string };

const UNREACHABLE: CommitOutcome = {
  status: "unknown",
  why: "the server couldn't be reached, or didn't answer, for the whole resolution budget",
};

/**
 * The outcome of a transaction whose COMMIT may have been sent (see the module comment): on a
 * dedicated connection to `target`, its session is ended, then its status polled (each read at
 * most 2 s, a failed connect counting as one) until it is final or `budgetMs` (from now, ending
 * the session included) ran out. Unknown when the server couldn't be reached or answer for the
 * whole budget, or at once when the status can't be known (`trustedStatus`: another server or
 * timeline, an id it never assigned, or one it forgot).
 */
export const resolveCommit = async (
  target: SideTarget,
  session: ServerSession | null,
  transaction: TransactionId,
  budgetMs = RESOLVE_BUDGET_MS,
): Promise<CommitOutcome> => {
  const endpoint = endpointOf(target);
  const deadline = Date.now() + budgetMs;
  const left = () => Math.max(1, deadline - Date.now());
  try {
    return await withSideConnection(target, async (sql) => {
      if (session) {
        await endSession(sql, session, Math.min(END_SESSION_DEADLINE_MS, left()));
      }
      while (Date.now() < deadline) {
        try {
          const answer = await commitStatus(
            sql,
            transaction.xid,
            endpoint,
            Math.min(STATUS_TRY_MS, left()),
          );
          const trusted = trustedStatus(answer, transaction.identity);
          if (trusted.status === "unknowable") {
            return { status: "unknown", why: trusted.why };
          }
          if (trusted.status === "committed" || trusted.status === "aborted") {
            return { status: trusted.status };
          }
        } catch {
          // Unreachable or slow this time: the next try may get through.
        }
        await delay(POLL_PAUSE_MS);
      }
      return UNREACHABLE;
    });
  } catch (error) {
    console.warn("[data source] couldn't open a connection to resolve a COMMIT", error);
    return UNREACHABLE;
  }
};
