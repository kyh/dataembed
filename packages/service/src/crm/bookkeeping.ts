/**
 * Bookkeeping: the writes to our database that go with a record write, its overlay values
 * (`record_value`) and timeline events (`record_event`). The source and our database are never
 * written in one transaction. A write is booked after its source COMMIT, ordered by a sequence
 * (`record_write_seq`, CACHE 1, so values rise in real time across sessions):
 *
 * 1. **Order.** Every write takes one `seq` (with the time it was taken, which dates its events).
 *    - A write with a source part (create, update, delete) takes it in its source transaction,
 *      once its rows are locked and written (the insert, the row-locking read and its updates,
 *      the delete) and right before COMMIT (`seqInSource`: one autocommit `nextval` on our
 *      database, as the source write's `beforeCommit`). Writes of one record wait for each
 *      other's row lock, so their `seq` order is the order the source applied them. If our
 *      database doesn't answer, the source write rolls back: nothing is written anywhere.
 *    - A write without one (overlay values only: an update of fields we store, `setCells`)
 *      takes it when it books, in its booking transaction once its records are locked, so it
 *      lands on top of everything booked before it and its event's before → after is what was
 *      stored. Each attempt takes a new one.
 *    - Every write also has a floor: a `seq` taken before it proved its records exist, so a
 *      delete with a higher `seq` may have removed them since. A write with a source part proves
 *      it under its row locks, so its floor is its `seq`; one without takes its floor
 *      (`takeSeq`) right before its lookup of the source.
 *    - A comment takes its `seq` (and time) as a write does, right before it is inserted.
 * 2. **Source.** The source write commits in its own transaction; nothing of ours is open
 *    meanwhile but that `nextval`, and its failure (COMMIT included) fails the write with nothing
 *    booked.
 * 3. **Book.** `runBookkeeping` books the write's plan (`bookkeeping-plan.ts`) in one transaction
 *    of ours, retried until a budget runs out. A cell is only written over one a write with a
 *    lower `seq` set (`write_seq`). A record a delete with a `seq` above the write's floor
 *    removed gets none of the write's cells (a tombstone: a write with a source part reports them
 *    back as a warning, `setCells` drops them, and an update of fields we store books nothing and
 *    fails NOT_FOUND, as its source part would have). A delete removes what writes that
 *    began before it (floor below its `seq`, `floor_seq`) left on its records, whenever they
 *    book: their cells, and the events of those that booked above its `seq` (writes without a
 *    source part that looked a record up before the delete removed it), so nothing they wrote
 *    is kept or listed after "deleted". A create clears the cells booked below its `seq`
 *    (`write_seq`). Events carry the write's id
 *    (`record_event.write_id`, unique per record), which every attempt checks first, so a retry
 *    after an attempt whose COMMIT landed unseen books nothing twice (and reports again the cells
 *    a delete dropped). One write sets at most `MAX_CELLS_PER_WRITE` cells, so every plan books
 *    well within an attempt's deadline.
 *
 * Writes of one record may book in another order than their `seq` (each books when its request
 * gets to it). Order holds anyway: a write booking after one with a higher `seq` leaves the cells
 * that one set as they are and out of its event (the record never showed its value), so every
 * cell ends with the value of the highest `seq`, and each field's before → after chain in `seq`
 * order is unbroken; column changes are what the source replaced and wrote, under its row lock.
 *
 * An attempt (`inAttempt` running `bookPlan`) runs in read committed (the role's default may be
 * stricter) with short timeouts and takes its locks in one fixed order: the organization, object
 * and attribute rows (`FOR KEY SHARE`, so a concurrent delete of any of them either waits for the
 * attempt or has already taken the rows' data with it), then advisory locks on the object and its
 * records. It then reads whether a retry already booked the write, takes the `seq` of a write
 * without a source part, reads which of its records a delete with a `seq` above the write's floor
 * removed (tombstones) and the cells as stored, and writes what `resolvePlan` says.
 *
 * Attempts are bounded on both ends. The client stops waiting for one after
 * `ATTEMPT_DEADLINE_MS`; it then sends nothing more (its COMMIT, if not sent yet, included: the
 * last check runs right before the callback returns). The server ends one within the statement,
 * lock and idle timeouts below, and `tcp_user_timeout` and keepalives end one whose peer is gone
 * (our host died, the network broke). One case runs none of these: postgres.js sends a
 * statement with parameters in two halves (Parse and Describe, then Bind and Execute once the
 * server described it), and a backend left waiting for the second half, its client gone and a
 * proxy still holding its side open, is neither idle nor running a statement. So an attempt
 * abandoned at its deadline, or whose connection was lost, is ended from another connection of
 * the pool (`endSession`: `pg_terminate_backend`, matched by pid and transaction start, taken
 * by the attempt's first statement); its locks free at once. At most `BOOKKEEPING_MAX_OPEN`
 * attempts hold app pool connections at once, `BOOKKEEPING_MAX_OPEN_PER_WORKSPACE` of them one
 * workspace's, handed out round-robin across workspaces. An attempt waits only on locks of its
 * own workspace, so one workspace's contention only takes its own share. Every writer of cells
 * takes the records' advisory keys before any cell row, in one order (`lockKeys`): attempts, and
 * a run's conditional release (`updateCellStatusIf`), so none deadlocks with another on rows.
 *
 * The patched driver (`patches/postgres@3.4.9.patch`) never sends another statement of a
 * transaction whose connection was lost, its COMMIT or ROLLBACK included: the pool may already
 * have reconnected that connection for someone else. It also fails a statement sent on a
 * connection that is closing instead of leaving it pending, so an abandoned attempt settles and
 * frees its slot.
 *
 * Remaining gaps, by design:
 * - A source COMMIT whose outcome is unknown (the connection was lost after it was sent) is
 *   reported as failed. If it landed, nothing is booked, and a retried create duplicates the row.
 * - A process that exits between the source COMMIT and its bookkeeping drops the bookkeeping
 *   without a log (attempts run inside the request; an outbox would fix it). If its host died
 *   behind a proxy that keeps the server's side open, nobody ends its open attempt: it holds its
 *   locks until the proxy gives the connection up.
 * - A write of a record and cells that books after a later write of the same cells has no entry
 *   for them in its event (the later value replaced its value before anyone could see it).
 * - A view or foreign table that can't lock rows (see `updateMany`) orders writes of one record
 *   only as far as its UPDATE locks what it writes.
 * - A write without a source part reads its records from the source after its floor. A delete
 *   that took its `seq` before that floor but committed after that read (a round trip) leaves
 *   the write's cells under the deleted id and its event after "deleted"; a delete and a create
 *   of the id both in between drop the write's cells and event from the new record.
 * - A key the source doesn't enforce as unique (a designated key with no unique index) doesn't
 *   make a create wait for a delete of its id: the two can take their `seq` in the other order
 *   than the source applied them, and the record then lists "deleted" last and loses its cells.
 * - An INSERT that returns a row that already existed (an upserting INSTEAD OF trigger) makes the
 *   create's clear remove that record's other overlay values.
 * - Several workspaces together can hold every slot and push others past the budget (their
 *   committed writes warn, overlay-only writes fail).
 * - Status-only rows start at `write_seq` 0, so a delete or create that books later removes them;
 *   among writes without a source part (status-only ones included), the last booked wins.
 * - An ambiguous COMMIT of the last attempt can warn needlessly, or fail an overlay-only write
 *   that was saved (retrying it is harmless).
 */
import { setTimeout as delay } from "node:timers/promises";

import { ORPCError } from "@orpc/server";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordEvent } from "@repo/db/drizzle-schema";
import postgres from "postgres";
import { z } from "zod";

import { isConnectionFailure } from "../datasource/postgres/connect";
import type { BookkeepingPlan, ChangedRecord, DroppedCell, WriteSeq } from "./bookkeeping-plan";
import {
  lockedRecordIds,
  planAttributeIds,
  planLocks,
  planValueAttributeIds,
  recordLocks,
  resolvePlan,
} from "./bookkeeping-plan";
import type { DbTransaction } from "./db-executor";
import type { OverlayWrite, RecordValueRow } from "./overlay";
import {
  clearOverlayRowsBefore,
  loadOverlayRows,
  updateOverlayStatusIf,
  writeOverlayRows,
} from "./overlay";
import { createSemaphore } from "./semaphore";

/** Longest wait for a row, advisory or table lock in a bookkeeping transaction. */
export const BOOKKEEPING_LOCK_TIMEOUT_MS = 1500;
/** Longest single statement in a bookkeeping transaction. */
export const BOOKKEEPING_STATEMENT_TIMEOUT_MS = 3000;
/** How long a bookkeeping transaction may sit idle (its client gone quiet) before it is ended. */
export const BOOKKEEPING_IDLE_TIMEOUT_MS = 2000;
/**
 * How long the server keeps sending to a client that stopped acknowledging (Linux): ends an
 * orphan blocked writing its reply to a peer that is gone, where neither timeout above fires.
 */
export const BOOKKEEPING_TCP_USER_TIMEOUT_MS = 4000;
/**
 * Keepalive probes from the server while an attempt is open (idle seconds, interval, count):
 * with `tcp_user_timeout`, they end an orphan waiting on a peer that is gone (our host died, or
 * the network between us broke) within about 4 s, even with nothing left to acknowledge.
 */
export const BOOKKEEPING_KEEPALIVES = { count: 2, idleS: 2, intervalS: 1 } as const;
/** How long the client waits for one attempt before abandoning it and trying again. */
export const ATTEMPT_DEADLINE_MS = 5000;
/**
 * How long a source write waits for its `seq` (`seqInSource`), and ending an abandoned attempt
 * (`endSession`) may take.
 */
export const SEQ_DEADLINE_MS = 2000;
/**
 * How long a write's bookkeeping is retried: from the source COMMIT, or from acceptance for a
 * write with no source part. No attempt or slot wait starts after it.
 */
export const BOOKKEEPING_BUDGET_MS = 15_000;
/** Pauses before each retry; the last repeats. */
export const RETRY_PAUSES_MS: readonly number[] = [100, 400, 1200, 2000];
/**
 * The most overlay cells one write may set (values or statuses). Booking that many takes about
 * 2 s, well within `ATTEMPT_DEADLINE_MS`; a plan much larger would outlast every attempt (and
 * hold its object's key meanwhile), so a write over it is refused before anything is written.
 */
export const MAX_CELLS_PER_WRITE = 10_000;
/** Bookkeeping transactions open at once in this process (the app pool has 10 connections). */
export const BOOKKEEPING_MAX_OPEN = 6;
/** Of those, how many one workspace may hold. */
export const BOOKKEEPING_MAX_OPEN_PER_WORKSPACE = 2;

const slots = createSemaphore(BOOKKEEPING_MAX_OPEN, {
  perKeyMax: BOOKKEEPING_MAX_OPEN_PER_WORKSPACE,
});

/** One of our client-side time limits ran out: a write's `seq`, an attempt, a slot wait. */
export class BookkeepingTimeoutError extends Error {
  override name = "BookkeepingTimeoutError";
}

/** SQLSTATEs worth another attempt: resources, shutdowns, conflicts, our timeouts. */
const RETRIED_SQLSTATES: ReadonlySet<string> = new Set([
  "25P03",
  "40001",
  "40P01",
  "53200",
  "53300",
  "55P03",
  "57014",
  "57P01",
  "57P02",
  "57P03",
  "57P05",
]);
/** SQLSTATEs of our lock and statement timeouts. */
const TIMEOUT_SQLSTATES: ReadonlySet<string> = new Set(["55P03", "57014"]);
/** The unique index a retry of a write that already booked runs into. */
const WRITE_INDEX = "record_event_write_idx";

/** The error and every error it wraps (drizzle wraps the driver's as `cause`). */
const causesOf = (cause: unknown) => {
  const chain: Error[] = [];
  for (let current = cause; current instanceof Error && chain.length < 10;) {
    chain.push(current);
    current = current.cause === current ? undefined : current.cause;
  }
  return chain;
};

/** Whether the connection failed or broke (refused, reset, timed out, its host not found, …). */
const isLostConnection = (cause: unknown) => causesOf(cause).some(isConnectionFailure);

/**
 * Whether a failed attempt is worth retrying: a lost, refused or unroutable connection (a
 * restart or failover, DNS included), our deadline, a server shutting down or out of resources,
 * a session it ended, a serialization failure or deadlock, our lock or statement timeout, or the
 * write already booked by an attempt we lost track of (the retry then finds it). Anything else
 * (a constraint, a bad value) is a data or code bug no retry fixes.
 */
export const isRetryable = (cause: unknown) =>
  isLostConnection(cause) ||
  causesOf(cause).some((error) => {
    if (error instanceof BookkeepingTimeoutError) {
      return true;
    }
    return (
      error instanceof postgres.PostgresError &&
      (error.code.startsWith("08") ||
        RETRIED_SQLSTATES.has(error.code) ||
        (error.code === "23505" && error.constraint_name === WRITE_INDEX))
    );
  });

/** Whether a failure is one of our timeouts (client deadlines, lock or statement timeouts). */
export const isOurTimeout = (cause: unknown) =>
  causesOf(cause).some(
    (error) =>
      error instanceof BookkeepingTimeoutError ||
      (error instanceof postgres.PostgresError && TIMEOUT_SQLSTATES.has(error.code)),
  );

/** How a write that saved nothing fails: our timeouts as a timeout, the rest as unavailable. */
export const notSaved = (cause: unknown) =>
  isOurTimeout(cause)
    ? new ORPCError("GATEWAY_TIMEOUT", {
        cause,
        message: "Couldn't save the change in time. Try again.",
      })
    : new ORPCError("SERVICE_UNAVAILABLE", {
        cause,
        message: "Couldn't save the change. Try again.",
      });

/** `work`, or a `BookkeepingTimeoutError` once `ms` passed (`work` itself goes on). */
export const within = async <T>(work: Promise<T>, ms: number, what: string) => {
  const controller = new AbortController();
  const expired = async () => {
    await delay(ms, undefined, { signal: controller.signal });
    throw new BookkeepingTimeoutError(`${what} took longer than ${ms} ms.`);
  };
  try {
    return await Promise.race([work, expired()]);
  } finally {
    controller.abort();
  }
};

/** The time a timestamp expression gives, as UTC text with microseconds (exact round trip). */
const utcText = (expression: ReturnType<typeof sql>) =>
  sql`to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The next `seq` of record writes and comments, as SQL. */
export const NEXT_SEQ = sql`nextval('public.record_write_seq')`;

/** `nextval` with the time it was taken (microseconds, UTC). */
const TAKE_SEQ = sql`SELECT ${NEXT_SEQ}::text AS "seq", ${utcText(sql`clock_timestamp()`)} AS "at"`;

const writeSeqRowSchema = z.object({
  at: z.string().min(1),
  seq: z.string().regex(/^\d+$/u),
});

const toWriteSeq = (rows: readonly unknown[]): WriteSeq => {
  const row = writeSeqRowSchema.parse(rows[0]);
  return { at: row.at, seq: Number(row.seq) };
};

/**
 * Takes the next `seq` (`TAKE_SEQ`, one autocommit `nextval` with the time it was taken) within
 * `deadlineMs`: a source write's (`seqInSource`, `SEQ_DEADLINE_MS`, as it holds the source's row
 * locks meanwhile), a write's floor or a comment's `seq` (the bookkeeping budget: nothing is held
 * while they wait, for an app connection too). A failure fails the write before anything is
 * saved, GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE.
 */
export const takeSeq = async (what: string, deadlineMs: number) => {
  try {
    return toWriteSeq(await within(db.execute(TAKE_SEQ), deadlineMs, what));
  } catch (error) {
    throw notSaved(error);
  }
};

/** The `seq` a source write took (null until it did). */
interface TakenSeq {
  value: WriteSeq | null;
}

/**
 * Takes a write's `seq` in its source transaction (see the module comment): pass it to the
 * source write as its options, whose `beforeCommit` takes the `seq` (one autocommit `nextval` on
 * our database, under its row locks, right before its COMMIT); once the write committed, `seq()`
 * is what it took. When our database doesn't answer within `SEQ_DEADLINE_MS`, the source write
 * rolls back and fails with GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE: nothing is written anywhere.
 */
export const seqInSource = () => {
  const taken: TakenSeq = { value: null };
  return {
    beforeCommit: async () => {
      taken.value = await takeSeq("Taking the write's seq", SEQ_DEADLINE_MS);
    },
    seq: () => {
      if (!taken.value) {
        throw new Error("The source write committed without taking its seq.");
      }
      return taken.value;
    },
  };
};

/** What booking a write did: the records that changed, and cells a concurrent delete dropped. */
export interface Booked {
  changed: ChangedRecord[];
  dropped: DroppedCell[];
  /**
   * For an update without a source part: its records a delete removed after it looked them up
   * (a `seq` above its floor). Then nothing was booked, as its source part would have failed.
   */
  gone: string[];
}

const NOTHING_BOOKED: Booked = { changed: [], dropped: [], gone: [] };

/** Rows per event insert. */
const EVENT_CHUNK = 1000;

const idList = (ids: readonly string[]) =>
  sql`(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`;

const recordIdRowsSchema = z.array(z.object({ recordId: z.string() }));
const idRowsSchema = z.array(z.object({ id: z.string() }));

/**
 * Takes the advisory keys of a write of some records' cells (`recordLocks`): the object's key,
 * then the records' keys, distinct and sorted. Every writer of cells takes them in this order
 * before touching a cell row, so writers of the same records queue here instead of deadlocking
 * on rows.
 */
const lockKeys = async (
  tx: DbTransaction,
  organizationId: string,
  objectId: string,
  locks: ReturnType<typeof recordLocks>,
  step: () => void = () => null,
) => {
  const objectKey = sql`hashtextextended(${`${organizationId}:${objectId}`}, 0)`;
  step();
  await tx.execute(
    locks.object === "exclusive"
      ? sql`SELECT pg_advisory_xact_lock(${objectKey})`
      : sql`SELECT pg_advisory_xact_lock_shared(${objectKey})`,
  );
  if (locks.recordIds.length > 0) {
    step();
    // One statement, keys distinct and sorted (the subquery isn't flattened: it has DISTINCT and
    // ORDER BY), so two writers locking some of the same records always meet in one order.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(locked.key) FROM (
  SELECT DISTINCT hashtextextended(${`${organizationId}:${objectId}:`} || id, 0) AS key
  FROM jsonb_array_elements_text(${JSON.stringify(locks.recordIds)}::jsonb) AS id
  ORDER BY key
) AS locked`);
  }
};

/**
 * Locks the plan's parent rows (organization, object, its attributes in id order) against
 * deletion, then the advisory keys `planLocks` names. Returns the attributes that still exist,
 * or null when the organization or object is gone (its cascade took the bookkeeping with it).
 */
const lockPlan = async (tx: DbTransaction, plan: BookkeepingPlan, step: () => void) => {
  const { objectId, organizationId } = plan;
  step();
  const organization = await tx.execute(
    sql`SELECT 1 FROM public.organization WHERE id = ${organizationId} FOR KEY SHARE`,
  );
  if (organization.length === 0) {
    return null;
  }
  step();
  const object = await tx.execute(
    sql`SELECT 1 FROM public.object WHERE organization_id = ${organizationId} AND id = ${objectId}::uuid FOR KEY SHARE`,
  );
  if (object.length === 0) {
    return null;
  }
  const attributeIds = planAttributeIds(plan);
  let live: string[] = [];
  if (attributeIds.length > 0) {
    step();
    const rows = await tx.execute(
      sql`SELECT id::text AS "id" FROM public.attribute WHERE organization_id = ${organizationId} AND object_id = ${objectId}::uuid AND id::text IN ${idList(attributeIds)} ORDER BY id FOR KEY SHARE`,
    );
    live = idRowsSchema.parse(rows).map((row) => row.id);
  }
  await lockKeys(tx, organizationId, objectId, planLocks(plan), step);
  return new Set(live);
};

/**
 * The plan's locked records that a delete with a `seq` above the write's floor removed (none for
 * a delete). That delete may have removed them after the write proved they exist (for a write
 * with a source part, the source applied it after the write: `seq` order is the source's for one
 * record), so the write's cells must not outlive it. A create's `seq` is above that of any delete
 * of an earlier record of its id: its INSERT followed that DELETE (a deferred key's included, see
 * `write` in the Postgres adapter).
 */
const tombstonedRecords = async (tx: DbTransaction, plan: BookkeepingPlan, step: () => void) => {
  const recordIds = lockedRecordIds(plan);
  if (plan.kind === "deleted" || recordIds.length === 0) {
    return new Set<string>();
  }
  step();
  const rows = await tx.execute(sql`SELECT DISTINCT record_id AS "recordId"
FROM public.record_event
WHERE organization_id = ${plan.organizationId}
  AND object_id = ${plan.objectId}::uuid
  AND record_id IN ${idList(recordIds)}
  AND kind = 'deleted'
  AND seq > ${plan.floorSeq}`);
  return new Set(recordIdRowsSchema.parse(rows).map((row) => row.recordId));
};

/**
 * A delete booking at `seq` removes, from its records' timelines, the events of writes that began
 * before it (floor below `seq`) but booked above it: writes without a source part that looked a
 * record up before the delete removed it. The delete removed their cells too
 * (`clearOverlayRowsBefore`), so nothing they wrote is listed after "deleted". A write with a
 * source part never qualifies (its floor is its `seq`), nor does a comment (no floor).
 */
const removeOverrunEvents = async (tx: DbTransaction, plan: BookkeepingPlan, seq: number) => {
  const recordIds = plan.records.map((record) => record.recordId);
  if (recordIds.length === 0) {
    return;
  }
  await tx.execute(sql`DELETE FROM public.record_event
WHERE organization_id = ${plan.organizationId}
  AND object_id = ${plan.objectId}::uuid
  AND record_id IN ${idList(recordIds)}
  AND seq > ${seq}
  AND floor_seq < ${seq}`);
};

/** The server session an attempt's transaction runs in: its backend, and when it began. */
interface AttemptSession {
  pid: number;
  startedAt: string;
}

const sessionRowSchema = z.object({
  pid: z.coerce.number().int(),
  startedAt: z.string().min(1),
});

/** An attempt's session once its first statement returned (null before, or once ended). */
interface SessionRef {
  current: AttemptSession | null;
}

/**
 * Ends an attempt's transaction on the server, from another connection of the pool: one that
 * was abandoned, or whose connection we lost. Its backend may live on, holding its locks, where
 * none of its timeouts runs: postgres.js sends a statement with parameters in two halves (Parse
 * and Describe, then Bind and Execute once the server described it), and a backend left waiting
 * for the second half (its client gone, a proxy still holding its side open) is neither idle
 * nor running a statement. Matched by pid and transaction start, so nothing else is ended (not
 * the next transaction of that backend, behind a pooler). Best effort: never rejects.
 */
const endSession = async (session: SessionRef) => {
  const ended = session.current;
  session.current = null;
  if (!ended) {
    return;
  }
  try {
    await within(
      db.execute(
        sql`SELECT pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE pid = ${ended.pid} AND xact_start = ${ended.startedAt}::timestamptz`,
      ),
      SEQ_DEADLINE_MS,
      "Ending an abandoned bookkeeping attempt",
    );
  } catch (error) {
    console.warn("[records] couldn't end an abandoned bookkeeping attempt", error);
  }
};

/** What an attempt runs in its transaction; `step` throws once the client stopped waiting. */
type AttemptWork<T> = (tx: DbTransaction, step: () => void) => Promise<T>;

/**
 * Runs `work` in one transaction of ours, an attempt (see the module comment): read committed,
 * the settings below, and its server session told to `session` by its first statement. `signal`
 * aborts once the client stopped waiting: no statement is sent after that, its COMMIT included,
 * so the attempt rolls back (unless its COMMIT is already on its way).
 */
const inAttempt = <T>(signal: AbortSignal, session: SessionRef, work: AttemptWork<T>) => {
  const step = () => {
    signal.throwIfAborted();
  };
  return db.transaction(
    async (tx): Promise<T> => {
      const { count, idleS, intervalS } = BOOKKEEPING_KEEPALIVES;
      step();
      const [settings] = await tx.execute(
        sql`SELECT set_config('lock_timeout', ${String(BOOKKEEPING_LOCK_TIMEOUT_MS)}, true), set_config('statement_timeout', ${String(BOOKKEEPING_STATEMENT_TIMEOUT_MS)}, true), set_config('idle_in_transaction_session_timeout', ${String(BOOKKEEPING_IDLE_TIMEOUT_MS)}, true), set_config('tcp_user_timeout', ${String(BOOKKEEPING_TCP_USER_TIMEOUT_MS)}, true), set_config('tcp_keepalives_idle', ${String(idleS)}, true), set_config('tcp_keepalives_interval', ${String(intervalS)}, true), set_config('tcp_keepalives_count', ${String(count)}, true), pg_backend_pid() AS "pid", ${utcText(sql`now()`)} AS "startedAt"`,
      );
      session.current = sessionRowSchema.parse(settings);
      const value = await work(tx, step);
      // The last check: past it, the driver sends COMMIT before any timer can run, so an attempt
      // the client stopped waiting for never commits after the caller was told it failed.
      step();
      return value;
    },
    { isolationLevel: "read committed" },
  );
};

/** Booking `plan`: what one attempt runs (see the module comment). */
const bookPlan =
  (plan: BookkeepingPlan): AttemptWork<Booked> =>
  async (tx, step) => {
    const { objectId, organizationId, sourceSeq, writeId } = plan;
    const live = await lockPlan(tx, plan, step);
    if (live === null) {
      return NOTHING_BOOKED;
    }
    // Read committed: this sees an attempt we lost track of that committed while we waited.
    step();
    const booked = await tx
      .select({ changes: recordEvent.changes, recordId: recordEvent.recordId })
      .from(recordEvent)
      .where(eq(recordEvent.writeId, writeId));
    if (booked.length > 0) {
      // Booked already (its COMMIT landed, its reply didn't). What a write with a source part
      // dropped is reported again: the cells of its records a delete with a higher seq removed.
      // (A write without one booked nothing for a record a delete had removed by then.)
      const { dropped } = sourceSeq
        ? resolvePlan(plan, sourceSeq.seq, {
            liveAttributeIds: live,
            stored: new Map(),
            tombstoned: await tombstonedRecords(tx, plan, step),
          })
        : NOTHING_BOOKED;
      return { changed: booked.filter((row) => row.changes.length > 0), dropped, gone: [] };
    }
    const tombstoned = await tombstonedRecords(tx, plan, step);
    if (!sourceSeq && plan.kind === "updated" && tombstoned.size > 0) {
      // An update of fields we store, of a record deleted since it was looked up, books nothing
      // (its caller fails it NOT_FOUND, as its source part would have).
      return { ...NOTHING_BOOKED, gone: [...tombstoned] };
    }
    step();
    // A write without a source part takes its seq here, under its records' locks: above that of
    // every write booked before it.
    const { at, seq } = sourceSeq ?? toWriteSeq(await tx.execute(TAKE_SEQ));
    const withCells = plan.records.filter((record) => record.cells.length > 0);
    step();
    const stored = await loadOverlayRows(
      tx,
      organizationId,
      objectId,
      [...new Set(withCells.flatMap((record) => record.cells.map((cell) => cell.attributeId)))],
      withCells.map((record) => record.recordId),
    );
    const resolved = resolvePlan(plan, seq, { liveAttributeIds: live, stored, tombstoned });
    step();
    if (plan.kind === "created" || plan.kind === "deleted") {
      await clearOverlayRowsBefore(tx, organizationId, objectId, resolved.cleared, {
        kind: plan.kind,
        seq,
      });
    }
    if (plan.kind === "deleted") {
      step();
      await removeOverrunEvents(tx, plan, seq);
    }
    await writeOverlayRows(
      tx,
      organizationId,
      objectId,
      resolved.cells,
      { floorSeq: plan.floorSeq, seq },
      step,
    );
    for (let start = 0; start < resolved.events.length; start += EVENT_CHUNK) {
      step();
      await tx.insert(recordEvent).values(
        resolved.events.slice(start, start + EVENT_CHUNK).map((event) => ({
          actor: plan.actor,
          changes: event.changes,
          createdAt: sql`${at}::timestamptz`,
          floorSeq: plan.floorSeq,
          kind: plan.kind,
          objectId,
          organizationId,
          recordId: event.recordId,
          seq,
          writeId,
        })),
      );
    }
    return { changed: resolved.changed, dropped: resolved.dropped, gone: [] };
  };

/** How an attempt ended, once; later calls are ignored. */
interface Settler<T> {
  promise: Promise<T>;
  reject: (cause: unknown) => void;
  resolve: (value: T) => void;
}

const settler = <T>(): Settler<T> => {
  const handlers: { reject: (cause: unknown) => void; resolve: (value: T) => void }[] = [];
  // oxlint-disable-next-line promise/avoid-new -- a deferred: an attempt ends from a timer or from its transaction, whichever comes first (ES2023 has no Promise.withResolvers)
  const promise = new Promise<T>((resolve, reject) => {
    handlers.push({ reject, resolve });
  });
  return {
    promise,
    reject: (cause) => {
      for (const handler of handlers) {
        handler.reject(cause);
      }
    },
    resolve: (value) => {
      for (const handler of handlers) {
        handler.resolve(value);
      }
    },
  };
};

/**
 * One attempt running `work` (`inAttempt`) for a workspace, once a slot is free (waiting at most
 * `slotWaitMs`). The attempt holds its slot while its transaction is open; past
 * `ATTEMPT_DEADLINE_MS` this stops waiting for it (it sends nothing more and rolls back), but its
 * slot stays taken until the driver gives its connection up, so connections stuck on a broken
 * path stay within the cap. An attempt abandoned, or whose connection was lost, is ended on the
 * server (`endSession`), so its locks free at once; the next attempt waits for that only when
 * the connection was lost.
 */
const attemptOnce = <T>(organizationId: string, slotWaitMs: number, work: AttemptWork<T>) => {
  const outcome = settler<T>();
  const slotWait = AbortSignal.timeout(slotWaitMs);
  const attempt = async () => {
    const session: SessionRef = { current: null };
    const abandon = new AbortController();
    const timer = setTimeout(() => {
      const timeout = new BookkeepingTimeoutError(
        `The bookkeeping attempt took longer than ${ATTEMPT_DEADLINE_MS} ms.`,
      );
      abandon.abort(timeout);
      outcome.reject(timeout);
      void endSession(session);
    }, ATTEMPT_DEADLINE_MS);
    try {
      outcome.resolve(await inAttempt(abandon.signal, session, work));
    } catch (error) {
      if (isLostConnection(error)) {
        await endSession(session);
      }
      outcome.reject(error);
    } finally {
      clearTimeout(timer);
    }
  };
  const holdSlot = async () => {
    try {
      await slots.use(attempt, { key: organizationId, signal: slotWait });
    } catch (error) {
      // Only waiting for a slot fails here: `attempt` never rejects.
      outcome.reject(
        error === slotWait.reason
          ? new BookkeepingTimeoutError("No bookkeeping slot came free within the budget.")
          : error,
      );
    }
  };
  void holdSlot();
  return outcome.promise;
};

/** Whether a plan has nothing to write: an update or cell write that changed nothing. */
const isEmpty = (plan: BookkeepingPlan) =>
  (plan.kind === "updated" || plan.kind === "enriched") &&
  plan.records.every((record) => record.cells.length === 0 && record.columnChanges.length === 0);

export interface BookkeepingOptions {
  /** Names the object in logs, e.g. `People (<object id>)`. */
  label: string;
  /** One attempt only: status-only cell writes (a retry could land a stale status). */
  once?: boolean;
  /** Whether the source was written (the log says what stands). */
  sourceWritten: boolean;
  /** When the budget started (ms since the epoch): the source COMMIT, or the acceptance. */
  startedAt: number;
}

export type BookkeepingOutcome =
  | (Booked & { ok: true })
  | {
      cause: unknown;
      ok: false;
      /** Whether the last failure was one of our timeouts. */
      timedOut: boolean;
    };

/**
 * Books `plan` (see the module comment): attempts, with pauses, until one commits, an error
 * that isn't worth retrying, or the budget is spent. Never rejects. A failure is logged with the
 * write's id, its `seq` (when it took one in its source), records and overlay attributes.
 */
export const runBookkeeping = async (
  plan: BookkeepingPlan,
  options: BookkeepingOptions,
): Promise<BookkeepingOutcome> => {
  if (isEmpty(plan)) {
    return { ...NOTHING_BOOKED, ok: true };
  }
  const deadline = options.startedAt + BOOKKEEPING_BUDGET_MS;
  let failure: Error = new BookkeepingTimeoutError(
    "The bookkeeping budget was spent before it began.",
  );
  for (let attempt = 0; ; attempt += 1) {
    if (attempt > 0) {
      const pause = RETRY_PAUSES_MS[Math.min(attempt, RETRY_PAUSES_MS.length) - 1] ?? 0;
      if (Date.now() + pause >= deadline) {
        break;
      }
      await delay(pause);
    }
    if (Date.now() >= deadline) {
      break;
    }
    try {
      const slotWaitMs = Math.max(0, deadline - Date.now());
      const booked = await attemptOnce(plan.organizationId, slotWaitMs, bookPlan(plan));
      return { ...booked, ok: true };
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      if (options.once || !isRetryable(error)) {
        break;
      }
    }
  }
  console.error(
    `[records] ${options.label}: ${options.sourceWritten ? "saved to the source, bookkeeping failed" : "bookkeeping failed, nothing was saved"}`,
    {
      attributeIds: planValueAttributeIds(plan),
      cause: failure,
      recordIds: plan.records.map((record) => record.recordId),
      seq: plan.sourceSeq?.seq ?? null,
      writeId: plan.writeId,
    },
  );
  return { cause: failure, ok: false, timedOut: isOurTimeout(failure) };
};

/**
 * Sets the status of cells whose stored status is one of `statuses` (`updateOverlayStatusIf`:
 * a run releasing the cells it still holds), as one attempt (`attemptOnce`: its settings,
 * deadline, slot, and ended on the server when abandoned or cut off), under the advisory keys an
 * attempt booking those records takes, in the same order: it never deadlocks with one on the cell
 * rows (that attempt would lock them in its own order). No retry: a conditional write that failed
 * changed nothing. Fails like an overlay-only write (`notSaved`).
 */
export const updateCellStatusIf = async (
  organizationId: string,
  objectId: string,
  writes: readonly OverlayWrite[],
  statuses: readonly RecordValueRow["status"][],
) => {
  if (writes.length === 0 || statuses.length === 0) {
    return;
  }
  const locks = recordLocks(writes.map((write) => write.recordId));
  try {
    await attemptOnce(organizationId, BOOKKEEPING_BUDGET_MS, async (tx, step) => {
      await lockKeys(tx, organizationId, objectId, locks, step);
      await updateOverlayStatusIf(tx, organizationId, objectId, writes, statuses, step);
    });
  } catch (error) {
    throw notSaved(error);
  }
};
