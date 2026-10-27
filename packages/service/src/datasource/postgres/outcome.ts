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
 *   from one server even behind a pooler: a status read from another server (a re-pointed name,
 *   a restore, a promoted replica) or from a replica that may lag is never used.
 * - `resolveCommit` does both, polling the status until it is final or its budget
 *   (`RESOLVE_BUDGET_MS`, ending the session included) ran out (the server can't be reached or
 *   answer): then the outcome is unknown.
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
export const END_SESSION_DEADLINE_MS = 2000;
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
 * The server's system identifier, when the role may read it (`pg_control_system()` is
 * executable by PUBLIC unless revoked), else NULL. Tells clusters apart where the endpoint
 * doesn't (a switchover, a restore or DNS moved under one name), and survives a re-pointing to
 * the same cluster through a pooler.
 */
export const SYSTEM_IDENTIFIER_SQL = `CASE WHEN has_function_privilege(to_regprocedure('pg_catalog.pg_control_system()'), 'EXECUTE') THEN (SELECT system_identifier::text FROM pg_catalog.pg_control_system()) END`;

/** A server's identity: `sys:<system identifier>`, else its endpoint (`endpointOf`). */
export const identityOf = (systemIdentifier: string | null | undefined, endpoint: string) =>
  systemIdentifier ? `sys:${systemIdentifier}` : endpoint;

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

/**
 * A transaction's state as one read found it: final (`committed`, `aborted`), not ended yet
 * (`in progress`), read from a server in recovery (`retry`: a replica may lag), or `unknown`
 * (older than the server's commit-log horizon).
 */
export type CommitStatus = "aborted" | "committed" | "in progress" | "retry" | "unknown";

/** What one status read found, and on which server. */
export interface CommitAnswer {
  identity: string;
  status: CommitStatus;
}

const statusRowSchema = z.object({
  recovery: z.enum(["true", "false"]),
  status: z.enum(["committed", "aborted", "in progress"]).nullable(),
  system: z.string().nullable(),
});

/**
 * Reads `xid`'s status once on `sql` (a dedicated connection), with the server's identity and
 * recovery state, in one statement (see the module comment). An xid at or above the snapshot's
 * xmax (one past the newest transaction that ended) hasn't ended: it reads `in progress` without
 * asking `txid_status`, which raises 22023 for an xid the server hasn't assigned yet. Such an xid
 * is the transaction's, still open, when the identity is its server's (another server's answer is
 * never used). Rejects when the server can't be reached or doesn't answer within `timeoutMs`.
 */
export const commitStatus = async (
  sql: DataSourceSql,
  xid: string,
  endpoint: string,
  timeoutMs = STATUS_TRY_MS,
): Promise<CommitAnswer> => {
  const id = `${xidSchema.parse(xid)}::bigint`;
  const reading = sql.unsafe(
    `SELECT CASE WHEN ${id} < txid_snapshot_xmax(txid_current_snapshot()) THEN txid_status(${id}) ELSE 'in progress' END AS "status", pg_is_in_recovery()::text AS "recovery", ${SYSTEM_IDENTIFIER_SQL} AS "system"`,
  );
  const [row] = await withDeadline(reading, timeoutMs, () => {
    reading.cancel();
  });
  const read = statusRowSchema.parse(row);
  const identity = identityOf(read.system, endpoint);
  if (read.recovery === "true") {
    return { identity, status: "retry" };
  }
  return { identity, status: read.status ?? "unknown" };
};

/** Server error classes that don't say a transaction rolled back. */
const OPEN_OUTCOME_CLASSES: ReadonlySet<string> = new Set(["08", "53", "57", "58", "XX"]);

/**
 * Whether a COMMIT's failure leaves its outcome open: a lost connection, our deadline, or a
 * server error of a class that doesn't say the transaction rolled back (connection, resources,
 * operator intervention, system or internal errors; looked for in the error and what it wraps).
 * Any other server error (a deferred constraint, a serialization failure) rolled it back.
 */
export const isAmbiguousCommitFailure = (cause: unknown) => {
  for (let current = cause, depth = 0; current instanceof Error && depth < 10; depth += 1) {
    if (current instanceof postgres.PostgresError) {
      return OPEN_OUTCOME_CLASSES.has(current.code.slice(0, 2));
    }
    current = current.cause === current ? undefined : current.cause;
  }
  return true;
};

/** A COMMIT's outcome, as far as `resolveCommit` could learn it. */
export type CommitOutcome = "aborted" | "committed" | "unknown";

/**
 * The outcome of a transaction whose COMMIT may have been sent (see the module comment): on a
 * dedicated connection to `target`, its session is ended, then its status polled (each read at
 * most 2 s, a failed connect counting as one) until it is final or `budgetMs` (from now, ending
 * the session included) ran out. Unknown when the server couldn't be reached or answer for the
 * whole budget, when the status can't be known (`unknown`), or when it came from another server
 * than the transaction's.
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
          if (answer.identity !== transaction.identity || answer.status === "unknown") {
            return "unknown";
          }
          if (answer.status === "committed" || answer.status === "aborted") {
            return answer.status;
          }
        } catch {
          // Unreachable or slow this time: the next try may get through.
        }
        await delay(POLL_PAUSE_MS);
      }
      return "unknown";
    });
  } catch (error) {
    console.warn("[data source] couldn't open a connection to resolve a COMMIT", error);
    return "unknown";
  }
};
