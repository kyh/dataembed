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
 * that no earlier attempt committed after all. Nothing is replayed after the source failed.
 *
 * Two splits remain, both rare. Every replay failing: the change happened without its activity
 * and overlay values. It is logged at error level with the record ids, and the write still
 * succeeds: the change did happen, and a retry would apply it twice. And a source deadline firing
 * while its COMMIT is in flight: reported as a failure, so ours rolls back even if that COMMIT
 * then lands.
 *
 * Our transactions are short and bounded: they set their own lock, statement and idle timeouts
 * (the idle one pinned, so a server or role default can't end ours while it waits), and at most
 * `BOOKKEEPING_MAX_OPEN` of them are open at once in a process, first attempts and replays alike,
 * so slow sources can't take the app pool from sign-in, reads and other tenants. They run on the
 * app pool (`db`), never on a source's pool (the managed source has its own).
 */
import { setTimeout as delay } from "node:timers/promises";

import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { timeoutError } from "../datasource/errors";
import { hasErrorCode } from "../datasource/postgres/connect";
import type { DbTransaction } from "./db-executor";
import { createSemaphore } from "./semaphore";

/** Longest wait for a row or table lock in a bookkeeping transaction. */
export const BOOKKEEPING_LOCK_TIMEOUT_MS = 2000;
/** Longest single statement in a bookkeeping transaction. */
export const BOOKKEEPING_STATEMENT_TIMEOUT_MS = 4000;
/** Longest wait, with our transaction prepared and open, for the source's COMMIT. */
export const BOOKKEEPING_COMMIT_WAIT_MS = 3000;
/** Our idle-in-transaction timeout: longer than that wait, so the server never cuts it short. */
const BOOKKEEPING_IDLE_TIMEOUT_MS = BOOKKEEPING_COMMIT_WAIT_MS + 2000;
/** Bookkeeping transactions open at once in this process (the app pool has 10 connections). */
export const BOOKKEEPING_MAX_OPEN = 4;
/** Pauses before each replay of bookkeeping that didn't commit after the source did. */
const REPLAY_DELAYS_MS = [200, 500, 1000];

const openTransactions = createSemaphore(BOOKKEEPING_MAX_OPEN);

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

const settingsRowSchema = z.object({ xid: z.string().min(1) });

/** Driver codes of a connection that is gone (postgres.js, node). */
const LOST_CONNECTION_CODES: ReadonlySet<string> = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
  "CONNECTION_ENDED",
  "ECONNRESET",
  "EPIPE",
]);

/**
 * Whether a failure (or one it wraps) means the connection is gone: a driver code above, or a
 * server error that ends the session (connection exceptions, operator intervention such as
 * `pg_terminate_backend`, an idle-in-transaction timeout).
 */
const isConnectionLoss = (cause: unknown): boolean =>
  cause instanceof Error &&
  ((hasErrorCode(cause) &&
    (LOST_CONNECTION_CODES.has(cause.code) ||
      cause.code.startsWith("08") ||
      cause.code.startsWith("57P") ||
      cause.code === "25P03")) ||
    (cause.cause !== cause && isConnectionLoss(cause.cause)));

/**
 * Never settles. A transaction callback awaits it once the transaction's connection is gone:
 * returning or throwing would make postgres.js send COMMIT or ROLLBACK on the closed socket, which
 * throws outside any promise (an uncaught exception). The transaction itself has already failed
 * by then, and nothing else holds the callback, so it is collected.
 */
const abandonDeadConnection = () =>
  // oxlint-disable-next-line promise/avoid-new -- a promise that deliberately never settles
  new Promise<never>(() => {
    // Nothing resolves it.
  });

/**
 * Runs `work` in a transaction of ours with the bookkeeping timeouts, handing it the transaction's
 * id (assigned up front, so whether it committed can be asked later). Takes no slot itself. When
 * the connection is lost (the transaction fails while `work` still runs, or a statement fails
 * because of it), the callback is left unsettled rather than sending anything more on it.
 */
const inTransaction = async <T>(work: (tx: DbTransaction, xid: string) => Promise<T>) => {
  const connection = { lost: false };
  try {
    return await db.transaction(async (tx) => {
      const [settings] = await tx.execute(
        sql`SELECT set_config('lock_timeout', ${String(BOOKKEEPING_LOCK_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(BOOKKEEPING_STATEMENT_TIMEOUT_MS)}, true), set_config('idle_in_transaction_session_timeout', ${String(BOOKKEEPING_IDLE_TIMEOUT_MS)}, true), pg_current_xact_id()::text AS "xid"`,
      );
      const { xid } = settingsRowSchema.parse(settings);
      let value: T;
      try {
        value = await work(tx, xid);
      } catch (error) {
        if (connection.lost || isConnectionLoss(error)) {
          return await abandonDeadConnection();
        }
        throw asWriteFailure(error);
      }
      if (connection.lost) {
        return await abandonDeadConnection();
      }
      return value;
    });
  } finally {
    // Settled while the callback may still run: only a lost connection does that (postgres.js
    // fails the transaction as soon as its connection closes).
    connection.lost = true;
  }
};

/**
 * Runs `work` in a transaction of ours with the bookkeeping timeouts, once one of the
 * `BOOKKEEPING_MAX_OPEN` slots is free.
 */
export const bookkeepingTransaction = <T>(work: (tx: DbTransaction) => Promise<T>) =>
  openTransactions.use(() => inTransaction((tx) => work(tx)));

const statusRowSchema = z.object({ status: z.string().nullable() });

/** Whether any of our transactions `xids` committed: true, false, or null while one is running. */
const anyCommitted = async (xids: readonly string[]) => {
  let running = false;
  for (const xid of xids) {
    const [row] = await db.execute(sql`SELECT pg_xact_status(${xid}::xid8) AS "status"`);
    const { status } = statusRowSchema.parse(row);
    if (status === "committed") {
      return true;
    }
    running ||= status === "in progress";
  }
  return running ? null : false;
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

export interface BookkeepingWrite<Result, Args extends unknown[]> {
  /**
   * Writes the bookkeeping in our open transaction from what the source write hands its
   * `beforeCommit`; returns the ids of the records it is for (for the log). It may run again, in
   * a new transaction, after an attempt that rolled back (see the module comment).
   */
  bookkeeping: (tx: DbTransaction, ...args: Args) => Promise<readonly string[]>;
  /** Names the object in logs, e.g. `People (<object id>)`. */
  label: string;
  /** The source write; it calls `beforeCommit` inside its transaction, before COMMIT. */
  sourceWrite: (beforeCommit: (...args: Args) => Promise<void>) => Promise<Result>;
}

/** Where our side of one write stands. */
interface OurSide<Args> {
  /** What the source handed `beforeCommit` (a replay writes from it again). */
  args: Args | null;
  /** Settles once our first transaction committed or didn't; null until `beforeCommit` ran. */
  done: Promise<Outcome> | null;
  /** Ids the bookkeeping is for, once it ran. */
  recordIds: readonly string[];
  /** Whether our transaction's callback started (it then holds an app connection). */
  started: boolean;
  /** Ids of our transactions so far (each may have committed even if its COMMIT seemed to fail). */
  xids: string[];
}

/**
 * Writes the bookkeeping again after the source committed and our first transaction didn't
 * (see the module comment): returns once an attempt committed, or one is found to have.
 */
const replay = async <Args extends unknown[]>(
  write: BookkeepingWrite<unknown, Args>,
  ours: OurSide<Args>,
  args: Args,
  first: Failure,
) => {
  let failure = first.cause;
  for (const pause of REPLAY_DELAYS_MS) {
    await delay(pause);
    try {
      const committed = await anyCommitted(ours.xids);
      if (committed) {
        return;
      }
      if (committed === null) {
        // An earlier attempt is still finishing (its COMMIT may yet land): look again later.
        failure = new Error("An earlier bookkeeping transaction is still in progress.");
        continue;
      }
      await openTransactions.use(() =>
        inTransaction(async (tx, xid) => {
          ours.xids.push(xid);
          ours.recordIds = await write.bookkeeping(tx, ...args);
        }),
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
  const { bookkeeping, sourceWrite } = write;
  /** Ours wrote its bookkeeping and waits, open, for the source (or failed doing so). */
  const prepared = createSignal<Outcome>();
  /** Whether the source committed: ours commits on true and rolls back on false. */
  const sourceCommitted = createSignal<boolean>();
  const ours: OurSide<Args> = { args: null, done: null, recordIds: [], started: false, xids: [] };
  let sourceFailed = false;

  const runOurs = async (args: Args): Promise<Outcome> => {
    try {
      await openTransactions.use(async () => {
        // The source gave up while this waited for a slot (its budget ran out): write nothing.
        if (sourceFailed) {
          throw new Error("The source write failed before its bookkeeping started.");
        }
        await inTransaction(async (tx, xid) => {
          ours.started = true;
          ours.xids.push(xid);
          if (sourceFailed) {
            throw new Error("The source write failed before its bookkeeping started.");
          }
          ours.recordIds = await bookkeeping(tx, ...args);
          prepared.send({ ok: true });
          const decision = await decisionWithin(
            sourceCommitted.promise,
            BOOKKEEPING_COMMIT_WAIT_MS,
          );
          if (decision === "expired") {
            throw new Error("The source's COMMIT outlasted our wait: the bookkeeping rolls back.");
          }
          if (!decision) {
            throw new Error("The source write failed; its bookkeeping rolls back.");
          }
        });
      });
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
    ours.args = args;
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
    sourceFailed = true;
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
  if (outcome && !outcome.ok && ours.args) {
    await replay(write, ours, ours.args, outcome);
  }
  return result;
};
