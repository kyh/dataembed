/**
 * A record write lands in two databases: the change in the record's source, and its bookkeeping
 * (overlay values, timeline events) in ours. `writeWithBookkeeping` commits them in the order
 * "prepare ours, commit theirs, then commit ours":
 *
 * 1. Inside the source's open transaction, after its statements and its deferred constraint
 *    checks, the adapter calls `beforeCommit`. It opens our transaction, writes the bookkeeping
 *    and reports it prepared, leaving our transaction open. A bookkeeping failure, or not
 *    preparing within the adapter's budget, rolls the source back: nothing is written anywhere.
 * 2. The source commits, then ours does. When the source's COMMIT fails (a serialization
 *    failure, a deadline), ours rolls back, so no activity is left for a change that didn't
 *    happen.
 *
 * The one split left is our COMMIT failing after the source's succeeded: the change happened
 * without its activity and overlay values. It is logged at error level with the record ids, and
 * the write still succeeds: the change did happen, and a retry would apply it twice. (A source
 * deadline firing while its COMMIT is in flight is reported as a failure, so ours rolls back even
 * if that COMMIT then lands: the same split, as rare.)
 *
 * Our transaction is kept short, since the source holds its row locks until it commits: it sets
 * its own lock and statement timeouts, and the adapter bounds how long the source waits for it to
 * prepare. It runs on the app pool (`db`), never on a source's pool (the managed source has its
 * own), so neither can starve the other.
 */
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";

import { timeoutError } from "../datasource/errors";
import { hasErrorCode } from "../datasource/postgres/connect";
import type { DbTransaction } from "./db-executor";

/** Longest wait for a row or table lock in a bookkeeping transaction. */
export const BOOKKEEPING_LOCK_TIMEOUT_MS = 2000;
/** Longest single statement in a bookkeeping transaction. */
export const BOOKKEEPING_STATEMENT_TIMEOUT_MS = 4000;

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

/** Runs `work` in a transaction of ours with the bookkeeping lock and statement timeouts. */
export const bookkeepingTransaction = <T>(work: (tx: DbTransaction) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('lock_timeout', ${String(BOOKKEEPING_LOCK_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(BOOKKEEPING_STATEMENT_TIMEOUT_MS)}, true)`,
    );
    try {
      return await work(tx);
    } catch (error) {
      throw asWriteFailure(error);
    }
  });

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

/** How one side of the write ended; never a rejection, so nothing is left unhandled. */
type Outcome = { ok: true } | { cause: unknown; ok: false };

export interface BookkeepingWrite<Result, Args extends unknown[]> {
  /**
   * Writes the bookkeeping in our open transaction from what the source write hands its
   * `beforeCommit`; returns the ids of the records it is for (for the log).
   */
  bookkeeping: (tx: DbTransaction, ...args: Args) => Promise<readonly string[]>;
  /** Names the object in logs, e.g. `People (<object id>)`. */
  label: string;
  /** The source write; it calls `beforeCommit` inside its transaction, before COMMIT. */
  sourceWrite: (beforeCommit: (...args: Args) => Promise<void>) => Promise<Result>;
}

/** Where our side of one write stands. */
interface OurSide {
  /** Settles once our transaction committed or rolled back; null until `beforeCommit` ran. */
  done: Promise<Outcome> | null;
  /** Ids the bookkeeping is for, once it ran. */
  recordIds: readonly string[];
  /** Whether our transaction's callback started (it then holds an app connection). */
  started: boolean;
}

/**
 * Runs `sourceWrite` with `bookkeeping` committed after it (see the module comment). Resolves
 * with the source write's result once both committed (or ours failed after the source's, which
 * is logged); rejects with the source write's error when it failed, after ours rolled back.
 */
export const writeWithBookkeeping = async <Result, Args extends unknown[]>({
  bookkeeping,
  label,
  sourceWrite,
}: BookkeepingWrite<Result, Args>): Promise<Result> => {
  /** Ours wrote its bookkeeping and waits, open, for the source (or failed doing so). */
  const prepared = createSignal<Outcome>();
  /** Whether the source committed: ours commits on true and rolls back on false. */
  const sourceCommitted = createSignal<boolean>();
  const ours: OurSide = { done: null, recordIds: [], started: false };
  let sourceFailed = false;

  const runOurs = async (args: Args): Promise<Outcome> => {
    try {
      await bookkeepingTransaction(async (tx) => {
        ours.started = true;
        // The source already gave up (e.g. while we waited for a connection): write nothing.
        if (sourceFailed) {
          throw new Error("The source write failed before its bookkeeping started.");
        }
        ours.recordIds = await bookkeeping(tx, ...args);
        prepared.send({ ok: true });
        if (!(await sourceCommitted.promise)) {
          throw new Error("The source write failed; its bookkeeping rolls back.");
        }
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
  if (outcome && !outcome.ok) {
    console.error(
      `[records] ${label}: the source change was saved but its activity/overlay values were not; records ${ours.recordIds.join(", ")}`,
      outcome.cause,
    );
  }
  return result;
};
