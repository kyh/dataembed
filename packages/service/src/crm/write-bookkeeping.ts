/**
 * A record write lands in two databases: the change in the record's source, and its bookkeeping
 * (overlay values, timeline events) in ours. `writeWithBookkeeping` commits them in the order
 * "prepare ours, commit theirs, then commit ours":
 *
 * 1. Inside the source's open transaction, after its statements and its deferred constraint
 *    checks, the adapter calls `beforeCommit`. It waits for a free bookkeeping slot, opens our
 *    transaction, writes the bookkeeping and reports it prepared, leaving our transaction open. A
 *    bookkeeping failure, or not preparing within the adapter's budget (the wait for a slot
 *    included), rolls the source back: nothing is written anywhere.
 * 2. The source commits, then ours does. When the source's COMMIT fails (a serialization
 *    failure, a deadline), ours rolls back, so no activity is left for a change that didn't
 *    happen.
 *
 * Ours waits for the source's COMMIT at most `BOOKKEEPING_COMMIT_WAIT_MS`, since it holds an app
 * connection and the overlay rows' locks meanwhile; past that it rolls back and lets go of both.
 * When the source then commits, or it committed but our COMMIT failed (an idle timeout, a
 * terminated backend, a lost connection), the bookkeeping is replayed in a new transaction of
 * ours: up to three times, with a short backoff, each time after checking (by transaction id)
 * that no earlier attempt committed after all. An earlier attempt can still be open on the server
 * when our side already lost it (a connection cut on our side only leaves the backend idle in its
 * transaction until our idle timeout): its backend is ended, only while it still runs that very
 * transaction, and the replay goes on once it rolled back; when it can't be ended, the replay
 * waits out the idle timeout. Nothing is replayed after the source failed.
 *
 * A replay writes what the first attempt would have, as of when it started: overlay values a
 * later write changed since then (it ran while ours was rolled back) are left as they are and
 * left out of the replay's event. Both the replay's events and the overlay values it writes are
 * dated when the first attempt started, not when the replay ran: the timeline keeps the order the
 * source committed the writes in, and a replay of a later write of the same cell still finds the
 * earlier write's value older than itself (the source commits writes of one row in the order
 * their first attempts started). A record deleted since gets nothing (see `replay-guard.ts`).
 *
 * Two splits remain, both rare. Every replay failing: the change happened without its activity
 * and overlay values. It is logged at error level with the record ids, and the write still
 * succeeds: the change did happen, and a retry would apply it twice. And a source deadline firing
 * while its COMMIT is in flight: reported as a failure, so ours rolls back even if that COMMIT
 * then lands.
 *
 * Our transactions are short and bounded: they set their own lock, statement and idle timeouts
 * (the idle one pinned, so a server or role default can't end ours while it waits). They run on
 * the app pool (`db`, 10 connections), never on a source's pool (the managed source has its own),
 * each in a slot of one of two lanes, so slow sources can't take the app pool from sign-in, reads
 * and other tenants:
 *
 * - `external` (`BOOKKEEPING_MAX_OPEN_EXTERNAL` slots, at most
 *   `BOOKKEEPING_MAX_OPEN_EXTERNAL_PER_WORKSPACE` of them one workspace's): first attempts of
 *   writes to a connected database, which wait for a COMMIT we don't control (a workspace
 *   controls how slow its own source's is).
 * - `fast` (`BOOKKEEPING_MAX_OPEN_FAST` slots, at most `BOOKKEEPING_MAX_OPEN_FAST_PER_WORKSPACE`
 *   of them one workspace's): everything that never waits on such a COMMIT. First attempts of
 *   writes to the managed source (its COMMIT is ours, and takes milliseconds), overlay-only
 *   updates (`bookkeepingTransaction`) and every replay (it runs once the source committed).
 *   Nothing in this lane may call a connected database.
 *
 * A freed slot goes to the workspaces waiting for that lane in turn. The limit that remains:
 * workspaces are free to make, so an attacker with many of them, each with a slow source, can
 * still hold every external slot and delay other tenants' writes to connected databases (up to
 * the write's budget, then a timeout). Managed-source writes, overlay-only writes and replays
 * don't wait behind them; a fast transaction waits at most our lock timeout for a cell or record
 * another transaction of ours holds. (Keying the external lane by a source's host or owner
 * instead wouldn't hold: a wildcard DNS name, a new database or a new account defeats it, and a
 * shared pooler host, such as Supabase's, would lump legitimate tenants together.)
 *
 * A lost connection fails our transaction like any other error. The driver (patched, see
 * `patches/postgres@3.4.9.patch`) never sends another statement of a transaction whose connection
 * was lost, its COMMIT or ROLLBACK included: the pool may already have reconnected that
 * connection for another caller's transaction.
 */
import { setTimeout as delay } from "node:timers/promises";

import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { timeoutError } from "../datasource/errors";
import { BEFORE_COMMIT_BUDGET_MS } from "../datasource/postgres/adapter";
import { hasErrorCode } from "../datasource/postgres/connect";
import type { DbTransaction } from "./db-executor";
import type { Semaphore } from "./semaphore";
import { createSemaphore } from "./semaphore";

/** Longest wait for a row or table lock in a bookkeeping transaction. */
export const BOOKKEEPING_LOCK_TIMEOUT_MS = 2000;
/** Longest single statement in a bookkeeping transaction. */
export const BOOKKEEPING_STATEMENT_TIMEOUT_MS = 4000;
/** Longest wait, with our transaction prepared and open, for the source's COMMIT. */
export const BOOKKEEPING_COMMIT_WAIT_MS = 3000;
/** Our idle-in-transaction timeout: longer than that wait, so the server never cuts it short. */
const BOOKKEEPING_IDLE_TIMEOUT_MS = BOOKKEEPING_COMMIT_WAIT_MS + 2000;
/**
 * Bookkeeping transactions that may wait on a COMMIT we don't control (a connected database's)
 * open at once in this process. With the fast lane's, at most 6 of the app pool's 10 connections.
 */
export const BOOKKEEPING_MAX_OPEN_EXTERNAL = 4;
/** Of those, how many one workspace may hold. */
export const BOOKKEEPING_MAX_OPEN_EXTERNAL_PER_WORKSPACE = 2;
/** Bookkeeping transactions that never wait on a COMMIT we don't control, open at once. */
export const BOOKKEEPING_MAX_OPEN_FAST = 2;
/** Of those, how many one workspace may hold. */
export const BOOKKEEPING_MAX_OPEN_FAST_PER_WORKSPACE = 1;
/** Pauses before each replay of bookkeeping that didn't commit after the source did. */
const REPLAY_DELAYS_MS = [200, 500, 1000];
/** How often an earlier attempt's status is checked while a replay waits for it to end. */
const SETTLE_POLL_MS = 100;
/** How long a replay waits for an earlier attempt whose backend it ended to roll back. */
const ENDED_SETTLE_MS = 1500;
/** Beyond our idle timeout, how long a replay waits for an attempt it couldn't end. */
const IDLE_SETTLE_MARGIN_MS = 500;

/**
 * Which slots a bookkeeping transaction takes (see the module comment): `external` for a first
 * attempt that waits on a connected database's COMMIT, `fast` for everything else.
 */
export type BookkeepingLane = "external" | "fast";

const slots: Readonly<Record<BookkeepingLane, Semaphore>> = {
  external: createSemaphore(BOOKKEEPING_MAX_OPEN_EXTERNAL, {
    perKeyMax: BOOKKEEPING_MAX_OPEN_EXTERNAL_PER_WORKSPACE,
  }),
  fast: createSemaphore(BOOKKEEPING_MAX_OPEN_FAST, {
    perKeyMax: BOOKKEEPING_MAX_OPEN_FAST_PER_WORKSPACE,
  }),
};

/** SQLSTATEs of a lock wait or statement our timeouts cut short. */
const TIMEOUT_CODES: ReadonlySet<string> = new Set(["55P03", "57014"]);

/** Whether a failure (or one it wraps) is one of our timeouts cutting a statement short. */
const isTimeout = (cause: unknown): boolean =>
  cause instanceof Error &&
  ((hasErrorCode(cause) && TIMEOUT_CODES.has(cause.code)) ||
    (cause.cause !== cause && isTimeout(cause.cause)));

/** A bookkeeping failure as the write reports it: our timeouts read as the write timing out. */
const asWriteFailure = (cause: unknown) =>
  cause instanceof Error && isTimeout(cause) ? timeoutError(cause) : cause;

/** One transaction of ours, as its first statement reports it. */
export interface OurTransaction {
  /** The backend running it (to end it, see `endOurTransaction`). */
  pid: number;
  /** When it started (`now()` as text: microseconds, which a JS date would lose). */
  startedAt: string;
  /** Its id, assigned up front so whether it committed can be asked later. */
  xid: string;
}

const ourTransactionSchema = z.object({
  pid: z.number().int(),
  startedAt: z.string().min(1),
  xid: z.string().min(1),
});

/**
 * Runs `work` in a transaction of ours with the bookkeeping timeouts, handing it the transaction
 * (`OurTransaction`). Takes no slot itself. Any failure rolls it back and is rethrown as the write
 * reports it; a lost connection too, failing the ROLLBACK or COMMIT the driver would send on it.
 */
const inTransaction = <T>(work: (tx: DbTransaction, ours: OurTransaction) => Promise<T>) =>
  db.transaction(async (tx) => {
    try {
      const [row] = await tx.execute(
        sql`SELECT set_config('lock_timeout', ${String(BOOKKEEPING_LOCK_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(BOOKKEEPING_STATEMENT_TIMEOUT_MS)}, true), set_config('idle_in_transaction_session_timeout', ${String(BOOKKEEPING_IDLE_TIMEOUT_MS)}, true), pg_current_xact_id()::text AS "xid", pg_backend_pid() AS "pid", now()::text AS "startedAt"`,
      );
      return await work(tx, ourTransactionSchema.parse(row));
    } catch (error) {
      throw asWriteFailure(error);
    }
  });

export interface BookkeepingTransactionOptions {
  /** How long to wait for a slot before failing as a timeout (default: a write's budget). */
  deadlineMs?: number;
  /** The workspace it writes for (see `BOOKKEEPING_MAX_OPEN_FAST_PER_WORKSPACE`). */
  workspaceId: string;
}

/**
 * Runs `work` in a transaction of ours with the bookkeeping timeouts, once one of the workspace's
 * fast slots is free (`work` may only use our database, see the module comment). Waiting longer
 * than `deadlineMs` for one fails with a timeout (GATEWAY_TIMEOUT through `withClientErrors`).
 */
export const bookkeepingTransaction = async <T>(
  work: (tx: DbTransaction) => Promise<T>,
  { deadlineMs = BEFORE_COMMIT_BUDGET_MS, workspaceId }: BookkeepingTransactionOptions,
) => {
  const signal = AbortSignal.timeout(deadlineMs);
  try {
    return await slots.fast.use(() => inTransaction((tx) => work(tx)), {
      key: workspaceId,
      signal,
    });
  } catch (error) {
    if (signal.aborted && error === signal.reason) {
      throw timeoutError(error instanceof Error ? error : undefined);
    }
    throw error;
  }
};

const statusRowSchema = z.object({ status: z.string().nullable() });

/** How our earlier transactions stand: one committed, or which may still. */
const standingOf = async (transactions: readonly OurTransaction[]) => {
  const running: OurTransaction[] = [];
  for (const transaction of transactions) {
    const [row] = await db.execute(
      sql`SELECT pg_xact_status(${transaction.xid}::xid8) AS "status"`,
    );
    const { status } = statusRowSchema.parse(row);
    if (status === "committed") {
      return { committed: true, running: [] };
    }
    if (status === "in progress") {
      running.push(transaction);
    }
  }
  return { committed: false, running };
};

const endedRowSchema = z.object({ ended: z.boolean() });

/**
 * Ends the backend running our transaction `transaction`, only while it still runs that very one
 * (a pid is reused by later sessions; a transaction id isn't): whether it was signalled. False
 * when no backend runs it (any more), or when the server refuses (a role may only end its own
 * sessions).
 */
export const endOurTransaction = async (transaction: OurTransaction) => {
  try {
    const [row] = await db.execute(
      sql`SELECT pg_terminate_backend(pid) AS "ended" FROM pg_stat_activity WHERE pid = ${transaction.pid} AND backend_xid = ${transaction.xid}::xid8::xid`,
    );
    return row !== undefined && endedRowSchema.parse(row).ended;
  } catch {
    // Refused: the replay waits out our idle timeout instead.
    return false;
  }
};

/**
 * How our earlier transactions ended, waiting while one may still commit (see the module
 * comment): "committed" when one did, "aborted" once none can, or "in progress" when one is still
 * running when the wait is over. A running one is ended first; its status is then awaited for
 * `ENDED_SETTLE_MS`, or until `waitOutUntil` when it couldn't be ended (our idle timeout ends it).
 */
const settleEarlierTransactions = async (
  transactions: readonly OurTransaction[],
  waitOutUntil: number,
) => {
  let standing = await standingOf(transactions);
  if (standing.running.length > 0) {
    let ended = true;
    for (const transaction of standing.running) {
      ended = (await endOurTransaction(transaction)) && ended;
    }
    const until = ended ? Date.now() + ENDED_SETTLE_MS : waitOutUntil;
    while (!standing.committed && standing.running.length > 0 && Date.now() < until) {
      await delay(SETTLE_POLL_MS);
      standing = await standingOf(transactions);
    }
  }
  if (standing.committed) {
    return "committed";
  }
  return standing.running.length > 0 ? "in progress" : "aborted";
};

/** A decision one side of the write waits for and the other makes. */
interface Signal<T> {
  promise: Promise<T>;
  send: (value: T) => void;
}

const createSignal = <T>(): Signal<T> => {
  const receivers: ((value: T) => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- a deferred: the decision is made outside the code that waits for it (ES2023 has no Promise.withResolvers)
  const promise = new Promise<T>((resolve) => {
    receivers.push(resolve);
  });
  return {
    promise,
    send: (value) => {
      for (const receive of receivers) {
        receive(value);
      }
    },
  };
};

/** The source's decision (true: it committed), or "expired" once `ms` passed without one. */
const decisionWithin = async (decision: Promise<boolean>, ms: number) => {
  const controller = new AbortController();
  try {
    return await Promise.race([
      decision,
      delay(ms, "expired" as const, { signal: controller.signal }),
    ]);
  } finally {
    controller.abort();
  }
};

/** A side of the write that failed, and why. */
interface Failure {
  cause: unknown;
  ok: false;
}

/** How one side of the write ended; never a rejection, so nothing is left unhandled. */
type Outcome = { ok: true } | Failure;

/** Which attempt at a write's bookkeeping a call is. */
export interface BookkeepingAttempt {
  /**
   * Null on the first attempt. On a replay, when the first one started (`now()` as text): an
   * overlay value changed after that was written by a later write and stays as it is, and the
   * replay's events are dated then (see the module comment).
   */
  replayOf: string | null;
}

export interface BookkeepingWrite<Result, Args extends unknown[]> {
  /**
   * Writes the bookkeeping in our open transaction from what the source write hands its
   * `beforeCommit`; returns the ids of the records it is for (for the log). It may run again, in
   * a new transaction, after an attempt that rolled back (`attempt.replayOf` set, see the module
   * comment).
   */
  bookkeeping: (
    tx: DbTransaction,
    attempt: BookkeepingAttempt,
    ...args: Args
  ) => Promise<readonly string[]>;
  /** Names the object in logs, e.g. `People (<object id>)`. */
  label: string;
  /**
   * The first attempt's slots: `external` when the source is a connected database (its COMMIT
   * may take as long as its owner makes it), `fast` for the managed source (see the module
   * comment). Replays always take a fast slot.
   */
  lane: BookkeepingLane;
  /** The source write; it calls `beforeCommit` inside its transaction, before COMMIT. */
  sourceWrite: (beforeCommit: (...args: Args) => Promise<void>) => Promise<Result>;
  /** The workspace it writes for (slots are handed out per workspace, see `slots`). */
  workspaceId: string;
}

/** Our first attempt, once its bookkeeping was written, and what the source handed it. */
interface Prepared<Args> {
  args: Args;
  transaction: OurTransaction;
}

/** Where our side of one write stands. */
interface OurSide<Args> {
  /** Settles once our first transaction committed or didn't; null until `beforeCommit` ran. */
  done: Promise<Outcome> | null;
  /** The first attempt, once prepared (a replay writes from it again). */
  prepared: Prepared<Args> | null;
  /** Ids the bookkeeping is for, once it ran. */
  recordIds: readonly string[];
  /** Whether our transaction's callback started (it then holds an app connection). */
  started: boolean;
  /** Our transactions so far (each may have committed even if its COMMIT seemed to fail). */
  transactions: OurTransaction[];
}

/**
 * Writes the bookkeeping again after the source committed and our first transaction didn't
 * (see the module comment): returns once an attempt committed, or one is found to have.
 */
const replay = async <Args extends unknown[]>(
  write: BookkeepingWrite<unknown, Args>,
  ours: OurSide<Args>,
  prepared: Prepared<Args>,
  first: Failure,
) => {
  const attempt: BookkeepingAttempt = { replayOf: prepared.transaction.startedAt };
  // An earlier attempt we can't end has been idle since before the source committed, so our idle
  // timeout ends it by then.
  const waitOutUntil = Date.now() + BOOKKEEPING_IDLE_TIMEOUT_MS + IDLE_SETTLE_MARGIN_MS;
  let failure = first.cause;
  for (const pause of REPLAY_DELAYS_MS) {
    await delay(pause);
    try {
      const earlier = await settleEarlierTransactions(ours.transactions, waitOutUntil);
      if (earlier === "committed") {
        return;
      }
      if (earlier === "in progress") {
        failure = new Error("An earlier bookkeeping transaction is still in progress.");
        continue;
      }
      // The source committed: nothing here waits on it, so a fast slot.
      await slots.fast.use(
        () =>
          inTransaction(async (tx, transaction) => {
            ours.transactions.push(transaction);
            ours.recordIds = await write.bookkeeping(tx, attempt, ...prepared.args);
          }),
        { key: write.workspaceId },
      );
      return;
    } catch (error) {
      failure = error;
    }
  }
  console.error(
    `[records] ${write.label}: the source change was saved but its activity/overlay values were not; records ${ours.recordIds.join(", ")}`,
    failure,
  );
};

/**
 * Runs `sourceWrite` with `bookkeeping` committed after it (see the module comment). Resolves
 * with the source write's result once both committed (or ours couldn't be, which is logged);
 * rejects with the source write's error when it failed, after ours rolled back.
 */
export const writeWithBookkeeping = async <Result, Args extends unknown[]>(
  write: BookkeepingWrite<Result, Args>,
): Promise<Result> => {
  const { bookkeeping, lane, sourceWrite, workspaceId } = write;
  /** Ours wrote its bookkeeping and waits, open, for the source (or failed doing so). */
  const prepared = createSignal<Outcome>();
  /** Whether the source committed: ours commits on true and rolls back on false. */
  const sourceCommitted = createSignal<boolean>();
  /** Aborts once the source write failed: ours, if still waiting for a slot, stops waiting. */
  const sourceGaveUp = new AbortController();
  const ours: OurSide<Args> = {
    done: null,
    prepared: null,
    recordIds: [],
    started: false,
    transactions: [],
  };

  const runOurs = async (args: Args): Promise<Outcome> => {
    try {
      await slots[lane].use(
        async () => {
          // The source gave up as this got its slot (its budget ran out): write nothing.
          sourceGaveUp.signal.throwIfAborted();
          await inTransaction(async (tx, transaction) => {
            ours.started = true;
            ours.transactions.push(transaction);
            sourceGaveUp.signal.throwIfAborted();
            ours.recordIds = await bookkeeping(tx, { replayOf: null }, ...args);
            ours.prepared = { args, transaction };
            prepared.send({ ok: true });
            const decision = await decisionWithin(
              sourceCommitted.promise,
              BOOKKEEPING_COMMIT_WAIT_MS,
            );
            if (decision === "expired") {
              throw new Error(
                "The source's COMMIT outlasted our wait: the bookkeeping rolls back.",
              );
            }
            if (!decision) {
              throw new Error("The source write failed; its bookkeeping rolls back.");
            }
          });
        },
        { key: workspaceId, signal: sourceGaveUp.signal },
      );
      return { ok: true };
    } catch (error) {
      // Before `prepared`, this fails the source write; after it, `prepared` was already sent.
      prepared.send({ cause: error, ok: false });
      return { cause: error, ok: false };
    }
  };

  const beforeCommit = async (...args: Args) => {
    if (ours.done) {
      throw new Error("A write's bookkeeping can only be prepared once.");
    }
    ours.done = runOurs(args);
    const outcome = await prepared.promise;
    if (!outcome.ok) {
      throw outcome.cause;
    }
  };

  let result: Result;
  try {
    result = await sourceWrite(beforeCommit);
  } catch (error) {
    sourceGaveUp.abort(new Error("The source write failed before its bookkeeping started."));
    sourceCommitted.send(false);
    // Wait for ours to roll back, unless it never got a connection: it then rolls back as soon
    // as it starts, without writing anything.
    if (ours.started) {
      await ours.done;
    }
    throw error;
  }
  sourceCommitted.send(true);
  const outcome = await ours.done;
  if (outcome && !outcome.ok && ours.prepared) {
    await replay(write, ours, ours.prepared, outcome);
  }
  return result;
};
