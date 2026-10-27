/**
 * Bookkeeping: the writes to our database that go with a record write, its overlay values
 * (`record_value`) and timeline events (`record_event`). The source and our database are never
 * written in one transaction. Writes are ordered by a sequence (`record_write_seq`, CACHE 1, so
 * values rise in real time across sessions):
 *
 * 1. **Every write takes its `seq` where it proves its records** (with the time it was taken,
 *    which dates its events).
 *    - A write with a source part (create, update of columns, delete) takes it in its source
 *      transaction, once its rows are locked and written and right before COMMIT: its intent
 *      (`recordIntent`, below) takes it. Writes of one row wait for each other's row lock, and
 *      creates, deletes, and updates of a relation that can't lock rows wait on the object's
 *      advisory key on the source (`datasource/postgres/adapter.ts`), so `seq` order is the order
 *      the source applied them.
 *    - A write without one (overlay values only, `setCells`, a comment) proves its records in one
 *      `READ ONLY` transaction on the source that looks them up under the object's key, shared,
 *      and takes its `seq` there (`takeSeq`) before that transaction ends: a delete of those
 *      records either committed before the lookup (not found: nothing is written) or waits for
 *      it (and has the higher `seq`).
 *    Retries of a write keep its `seq`. Every plan names the object's key its record ids are in
 *    (`PlanBase.key`): an intent or a booking that finds another key (it changed meanwhile, see
 *    `objects.ts`) saves nothing.
 * 2. **Intent.** A source write records its intent right before its COMMIT (`recordIntent`): one
 *    `record_write_intent` row, in a short transaction of ours, carrying the `seq` (taken by the
 *    INSERT itself), the source transaction's id and server, and the write's plan. If our database
 *    doesn't take it within `SEQ_DEADLINE_MS` (resolving its COMMIT included, should the reply be
 *    lost), the source write rolls back. Booking the write deletes it. One left behind (the
 *    process died, booking ran out of time, the source COMMIT's outcome couldn't be learned, or
 *    the source write rolled back after it landed) is booked or dropped by the recovery sweep
 *    (`bookkeeping-recovery.ts`) from the source transaction's outcome. A source COMMIT whose
 *    reply never came is resolved before the write answers (`datasource/postgres/outcome.ts`).
 * 3. **Book.** `runBookkeeping` books the write's plan (`bookkeeping-plan.ts`) in one transaction
 *    of ours, retried until a budget runs out. Each part of a cell (value, status) is only written
 *    over a lower `seq`. A record a clearing event above the write's `seq` ended (a delete, or a
 *    create that made a new row) gets none of the write's cells (a tombstone: a write with a
 *    source part reports them back as a warning, `setCells` drops them, and an update of fields we
 *    store books nothing and fails NOT_FOUND, as its source part would have). A clearing write
 *    below this one's `seq` whose intent is still pending will clear what it ended: this write's
 *    changes are listed from what that leaves. Events carry the write's id
 *    (`record_event.write_id`, unique per record), which every attempt checks first, so a retry
 *    after an attempt whose COMMIT landed unseen books nothing twice. The booking that inserts a
 *    write's events announces it (`announceBooked`): the request's, or the sweep's that books it
 *    later, leaving out records a later clearing event ended. One write sets at most
 *    `MAX_CELLS_PER_WRITE` cells, so every plan books well within an attempt's deadline.
 *
 * Writes of one record may book in another order than their `seq` (each books when its request,
 * or the sweep, gets to it). Order holds anyway: a write booking after one with a higher `seq`
 * leaves the parts that one set as they are and out of its event (the record never showed its
 * value), so every cell ends with the parts of the highest `seq`, and each field's before → after
 * chain in `seq` order is unbroken; column changes are what the source replaced and wrote.
 *
 * An attempt (`inAttempt`) runs in read committed (the role's default may be stricter) with short
 * timeouts and takes its locks in one fixed order: the organization, object and attribute rows
 * (`FOR KEY SHARE`, so a concurrent delete of any of them either waits for the attempt or has
 * already taken the rows' data with it), then advisory keys on the object and on every record it
 * books an event for, so two bookings of one record never interleave. Its first statements carry
 * no parameters: the one every transaction of ours opens with (its idle timeout and keepalives,
 * `@repo/db/drizzle-client`), then `ATTEMPT_SETTINGS`, so the timeouts are armed before any
 * statement postgres.js sends in two halves.
 *
 * Attempts are bounded on both ends. The client stops waiting for one after
 * `ATTEMPT_DEADLINE_MS`; it then sends nothing more (its COMMIT, if not sent yet, included: the
 * last check runs right before the callback returns). The server ends one within the statement,
 * lock and idle timeouts below, and `tcp_user_timeout` and keepalives end one whose peer is gone.
 * An attempt abandoned at its deadline, or whose connection was lost, is also ended from a
 * dedicated connection (`endSessionOn`). One whose COMMIT was on its way when that happened is
 * resolved there first (`resolveCommit`): committed, its outcome stands; aborted, it is retried;
 * unknown (our database unreachable for the whole resolution), the write reports that. At most
 * `BOOKKEEPING_MAX_OPEN` attempts hold app pool connections at once,
 * `BOOKKEEPING_MAX_OPEN_PER_WORKSPACE` of them one workspace's, handed out round-robin across
 * workspaces; an attempt waits at most `BOOKKEEPING_LOCK_TIMEOUT_MS` per lock, so a slot is held
 * for its own work plus short waits, and a waiting workspace is served within a rotation. Every
 * writer of cells takes the records' advisory keys before any cell row, in one order
 * (`lockKeys`): attempts, and a run's conditional release (`updateCellStatusIf`), so none
 * deadlocks with another on rows.
 *
 * The patched driver (`patches/postgres@3.4.9.patch`) never sends another statement of a
 * transaction whose connection was lost, its COMMIT or ROLLBACK included: the pool may already
 * have reconnected that connection for someone else. It fails a statement sent on a connection
 * that is closing instead of leaving it pending, so an abandoned attempt settles and frees its
 * slot; a connection whose session was ended (`endSessionOn`) reconnects without the server's
 * last error, which would otherwise fail the next request's first query on it. And inside a
 * transaction it ends the first half of a statement with Sync, so a backend whose client vanished
 * between the halves is idle in transaction, where its idle timeout ends it.
 *
 * Nothing in this module is left open. What lies outside our control (a customer database that
 * refuses the functions writes need, loses commits in a failover, lets another writer duplicate a
 * key it doesn't enforce, or can't lock a relation's rows; an INSERT a view or rule may turn into
 * an update) is detected and handled where it arises, and listed in ARCHITECTURE.md.
 */
import { setTimeout as delay } from "node:timers/promises";

import { ORPCError } from "@orpc/server";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordEvent, recordWriteIntent } from "@repo/db/drizzle-schema";
import postgres from "postgres";
import { z } from "zod";

import type { WriteContext } from "../datasource/adapter";
import type { SideTarget } from "../datasource/pool-cache";
import { isConnectionFailure } from "../datasource/postgres/connect";
import type { ServerSession, TransactionId } from "../datasource/postgres/outcome";
import {
  endSessionOn,
  identityOf,
  isAmbiguousCommitFailure,
  isTransactionXid,
  RESOLVE_BUDGET_MS,
  resolveCommit,
  sessionOf,
  SYSTEM_IDENTIFIER_SQL,
  utcMicros,
} from "../datasource/postgres/outcome";
import { emitWorkspaceEvent } from "../plugins/events";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type {
  BookkeepingPlan,
  ChangedRecord,
  DroppedCell,
  WritePlan,
  WriteSeq,
} from "./bookkeeping-plan";
import {
  clearsRecords,
  hasSourcePart,
  isEmptyPlan,
  planAttributeIds,
  planLocks,
  planValueAttributeIds,
  recordLocks,
  resolvePlan,
} from "./bookkeeping-plan";
import type { DbTransaction } from "./db-executor";
import type { RecordEventRow } from "./dto";
import type { OverlayWrite, RecordValueRow } from "./overlay";
import {
  clearOverlayRowsBefore,
  loadOverlayRows,
  updateOverlayStatusIf,
  writeOverlayRows,
} from "./overlay";
import { createSemaphore } from "./semaphore";

/** Longest wait for a row, advisory or table lock in a bookkeeping transaction. */
export const BOOKKEEPING_LOCK_TIMEOUT_MS = 250;
/** Longest single statement in a bookkeeping transaction. */
export const BOOKKEEPING_STATEMENT_TIMEOUT_MS = 3000;
/** How long a bookkeeping transaction may sit idle (its client gone quiet) before it is ended. */
export const BOOKKEEPING_IDLE_TIMEOUT_MS = 2000;
/** How long the client waits for one attempt before abandoning it and trying again. */
export const ATTEMPT_DEADLINE_MS = 5000;
/**
 * How long a write waits for its `seq` while it holds the source's locks: its intent
 * (`recordIntent`) in a source transaction, its `takeSeq` in a prove.
 */
export const SEQ_DEADLINE_MS = 2000;
/** How long a write's bookkeeping is retried in its request. No attempt starts after it. */
export const BOOKKEEPING_BUDGET_MS = 15_000;
/** Pauses before each retry; the last repeats. */
export const RETRY_PAUSES_MS: readonly number[] = [100, 400, 1200, 2000];
/**
 * The most overlay cells one write may set (values or statuses). Booking that many takes about
 * 2 s, well within `ATTEMPT_DEADLINE_MS`; a plan much larger would outlast every attempt (and
 * hold its object's key meanwhile), so a write over it is refused before anything is written.
 */
export const MAX_CELLS_PER_WRITE = 10_000;
/**
 * The largest plan an intent stores (UTF-8 bytes of its JSON). A maximal write (500 records of
 * 20 values, with 1,500 column changes) is about 3 MB and is stored well within the intent's
 * deadline; a larger one is refused (BAD_REQUEST) and its source write rolls back.
 */
export const INTENT_MAX_BYTES = 4 * 1024 * 1024;
/**
 * How long an intent is left to its request (from its INSERT), and to a sweep (from its claim):
 * past the request's own booking window, so a sweep only books what the request couldn't.
 */
export const INTENT_LEASE_MS = 60_000;
/** Bookkeeping transactions open at once in this process (the app pool has 10 connections). */
export const BOOKKEEPING_MAX_OPEN = 6;
/** Of those, how many one workspace may hold. */
export const BOOKKEEPING_MAX_OPEN_PER_WORKSPACE = 2;

const slots = createSemaphore(BOOKKEEPING_MAX_OPEN, {
  perKeyMax: BOOKKEEPING_MAX_OPEN_PER_WORKSPACE,
});

/**
 * A bookkeeping failure of our own making: one of our client-side time limits ran out (a write's
 * `seq`, an attempt, a slot wait, the budget), an attempt's COMMIT was sent and its outcome
 * couldn't be learned (`commit_unknown`: our database couldn't be reached or answer for the whole
 * resolution budget, see `resolveCommit`), or the object's key changed since the write proved its
 * records (`rekeyed`: its record ids name other records now).
 */
export class BookkeepingError extends Error {
  override name = "BookkeepingError";
  readonly reason: "commit_unknown" | "rekeyed" | "timeout";

  constructor(reason: BookkeepingError["reason"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

const timedOut = (message: string) => new BookkeepingError("timeout", message);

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
 * (a constraint, a bad value) is a data or code bug no retry fixes; neither an attempt whose
 * COMMIT's outcome couldn't be learned (our database is unreachable) nor a write whose object's
 * key changed is retried.
 */
export const isRetryable = (cause: unknown) =>
  !(cause instanceof BookkeepingError && cause.reason !== "timeout") &&
  (isLostConnection(cause) ||
    causesOf(cause).some((error) => {
      if (error instanceof BookkeepingError) {
        return error.reason === "timeout";
      }
      return (
        error instanceof postgres.PostgresError &&
        (error.code.startsWith("08") ||
          RETRIED_SQLSTATES.has(error.code) ||
          (error.code === "23505" && error.constraint_name === WRITE_INDEX))
      );
    }));

/** Whether a failure is one of our timeouts (client deadlines, lock or statement timeouts). */
export const isOurTimeout = (cause: unknown) =>
  causesOf(cause).some(
    (error) =>
      (error instanceof BookkeepingError && error.reason === "timeout") ||
      (error instanceof postgres.PostgresError && TIMEOUT_SQLSTATES.has(error.code)),
  );

/** Why bookkeeping that didn't land failed. */
export type BookkeepingFailure =
  /** The object's key changed since the write proved its records. */
  | "rekeyed"
  /** Our time limits ran out: a lock or statement timeout, an attempt or the budget. */
  | "timeout"
  /** Our database refused or couldn't be reached. */
  | "unavailable"
  /** An attempt's COMMIT was sent and its outcome couldn't be learned. */
  | "unknown";

const failureOf = (cause: unknown): BookkeepingFailure => {
  if (cause instanceof BookkeepingError && cause.reason === "commit_unknown") {
    return "unknown";
  }
  if (cause instanceof BookkeepingError && cause.reason === "rekeyed") {
    return "rekeyed";
  }
  return isOurTimeout(cause) ? "timeout" : "unavailable";
};

/** A write whose object was deleted, or given another key, since it proved its records. */
const objectChanged = (cause?: unknown) =>
  new ORPCError("CONFLICT", {
    cause,
    message:
      "This object was changed (deleted, or given another key) while the change was being saved: nothing was saved. Reload and try again.",
  });

/**
 * How a write without a source part fails when its bookkeeping didn't land: our timeouts as a
 * timeout, an outcome we couldn't learn as unavailable (saving again is harmless: it re-applies),
 * a key that changed under it as a conflict, the rest as unavailable. Nothing was saved, unless
 * the outcome is unknown.
 */
export const notSaved = (cause: unknown, failure = failureOf(cause)) => {
  switch (failure) {
    case "rekeyed": {
      return objectChanged(cause);
    }
    case "timeout": {
      return new ORPCError("GATEWAY_TIMEOUT", {
        cause,
        message: "Couldn't save the change in time. Try again.",
      });
    }
    case "unknown": {
      return new ORPCError("SERVICE_UNAVAILABLE", {
        cause,
        message: "Couldn't confirm the change was saved. Saving it again is safe.",
      });
    }
    case "unavailable": {
      return new ORPCError("SERVICE_UNAVAILABLE", {
        cause,
        message: "Couldn't save the change. Try again.",
      });
    }
    default: {
      const unknownFailure: never = failure;
      return unknownFailure;
    }
  }
};

/** `work`, or a `BookkeepingError` (`timeout`) once `ms` passed (`onTimeout` runs first). */
export const within = async <T>(
  work: Promise<T>,
  ms: number,
  what: string,
  onTimeout: () => void = () => null,
) => {
  const controller = new AbortController();
  const expired = async () => {
    await delay(ms, undefined, { signal: controller.signal });
    onTimeout();
    throw timedOut(`${what} took longer than ${ms} ms.`);
  };
  try {
    return await Promise.race([work, expired()]);
  } finally {
    controller.abort();
  }
};

const writeSeqRowSchema = z.object({
  at: z.string().min(1),
  seq: z.string().regex(/^\d+$/u),
});

/** A `seq` row as read (`writeSeqRowSchema`), as a `WriteSeq`. */
const toWriteSeq = (row: z.infer<typeof writeSeqRowSchema>): WriteSeq => ({
  at: row.at,
  seq: Number(row.seq),
});

/** `nextval` with the time it was taken (microseconds, UTC). No parameters. */
const TAKE_SEQ = `SELECT nextval('public.record_write_seq')::text AS "seq", ${utcMicros("clock_timestamp()")} AS "at"`;

/**
 * Takes the next `seq` for a write without a source part, at its proof: one autocommit
 * `nextval` on our database (no parameters), while the prove's transaction holds the object's
 * key on the source. Cancelled after `SEQ_DEADLINE_MS`; failing, the write fails with nothing
 * saved (GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE).
 */
export const takeSeq = async () => {
  const taking = db.$client.unsafe(TAKE_SEQ);
  try {
    const [row] = await within(taking, SEQ_DEADLINE_MS, "Taking the write's seq", () => {
      taking.cancel();
    });
    return toWriteSeq(writeSeqRowSchema.parse(row));
  } catch (error) {
    throw notSaved(error);
  }
};

/** What booking a write did: the records that changed, and cells a concurrent delete dropped. */
export interface Booked {
  changed: ChangedRecord[];
  dropped: DroppedCell[];
  /** The write's events as stored (inserted now, or found booked). */
  events: RecordEventRow[];
  /** Whether this booking inserted the write's events (not one that found it booked). */
  inserted: boolean;
  /**
   * Its records a clearing event with a higher `seq` ended (a delete, or a re-create, after this
   * write proved them): they aren't announced. An update without a source part books nothing
   * then, as its source part would have failed.
   */
  tombstoned: string[];
}

const NOTHING_BOOKED: Booked = {
  changed: [],
  dropped: [],
  events: [],
  inserted: false,
  tombstoned: [],
};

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
  step: () => void,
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

const sameKeyRowsSchema = z.array(z.object({ sameKey: z.boolean() }));

/**
 * Locks the plan's parent rows (organization, object, its attributes in id order) against
 * deletion, then the advisory keys `planLocks` names. Returns the attributes that still exist,
 * or null when the organization or object is gone (its cascade took the bookkeeping with it).
 * Throws `rekeyed` when the object's key isn't the plan's: changing it locks the object's row
 * too, so it either committed before this read or waits for this booking.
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
  const [object] = sameKeyRowsSchema.parse(
    await tx.execute(
      sql`SELECT coalesce(to_jsonb(primary_key) = ${JSON.stringify(plan.key)}::jsonb, false) AS "sameKey" FROM public.object WHERE organization_id = ${organizationId} AND id = ${objectId}::uuid FOR KEY SHARE`,
    ),
  );
  if (!object) {
    return null;
  }
  if (!object.sameKey) {
    throw new BookkeepingError("rekeyed", "The object's key changed since the write proved it.");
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
 * The plan's records that a clearing event above the write's `seq` ended: a delete, or a create
 * that made a new row, after this write proved an earlier record of the id. Every proof of a
 * record (a row lock, a prove reading it) comes after the clearing write that made it, so a write
 * with a lower `seq` proved the record before. Read under the records' keys, which every booking
 * of them takes.
 */
const tombstonedRecords = async (tx: DbTransaction, plan: BookkeepingPlan, step: () => void) => {
  const recordIds = plan.records.map((record) => record.recordId);
  step();
  const rows = await tx.execute(sql`SELECT DISTINCT record_id AS "recordId"
FROM public.record_event
WHERE organization_id = ${plan.organizationId}
  AND object_id = ${plan.objectId}::uuid
  AND record_id IN ${idList(recordIds)}
  AND clears
  AND seq > ${plan.seq.seq}`);
  return new Set(recordIdRowsSchema.parse(rows).map((row) => row.recordId));
};

const pendingClearRowsSchema = z.array(
  z.object({ recordId: z.string(), seq: z.string().regex(/^\d+$/u) }),
);

/**
 * For an update's or a cell write's records with cells: the highest `seq` below the write's of a
 * clearing write still pending (its intent not booked yet), per record. Such a write committed on
 * the source before this one proved the record (it made, or ended, the incarnation this one
 * found), so its intent is visible here; booking it will clear the cells below its `seq`, and this
 * write's changes are listed from what that leaves (see `bookkeeping-plan.ts`).
 */
const pendingClearsOf = async (tx: DbTransaction, plan: BookkeepingPlan, step: () => void) => {
  const recordIds = plan.records
    .filter((record) => record.cells.length > 0)
    .map((record) => record.recordId);
  if ((plan.kind !== "updated" && plan.kind !== "enriched") || recordIds.length === 0) {
    return new Map<string, number>();
  }
  step();
  const rows =
    await tx.execute(sql`SELECT entry ->> 'recordId' AS "recordId", max(intent.seq)::text AS "seq"
FROM public.record_write_intent AS intent
CROSS JOIN LATERAL jsonb_array_elements(intent.plan -> 'records') AS entry
WHERE intent.organization_id = ${plan.organizationId}
  AND intent.object_id = ${plan.objectId}::uuid
  AND intent.clears
  AND intent.seq < ${plan.seq.seq}
  AND entry ->> 'recordId' IN ${idList(recordIds)}
GROUP BY 1`);
  return new Map(pendingClearRowsSchema.parse(rows).map((row) => [row.recordId, Number(row.seq)]));
};

/** Where an attempt is, for ending it on the server and resolving its COMMIT. */
interface AttemptState<T> {
  /** Set once its work returned: its COMMIT is on its way. */
  committing: boolean;
  result: { value: T } | null;
  session: ServerSession | null;
  transaction: TransactionId | null;
}

/**
 * An attempt's own first statement, after the one every transaction of ours opens with (its idle
 * timeout and keepalives, see `@repo/db/drizzle-client`): its tighter limits (no parameters, see
 * the module comment), and its backend, start, transaction id and our database's identity.
 */
const ATTEMPT_SETTINGS = sql.raw(
  [
    `SELECT set_config('lock_timeout', '${BOOKKEEPING_LOCK_TIMEOUT_MS}', true)`,
    `set_config('statement_timeout', '${BOOKKEEPING_STATEMENT_TIMEOUT_MS}', true)`,
    `set_config('idle_in_transaction_session_timeout', '${BOOKKEEPING_IDLE_TIMEOUT_MS}', true)`,
    `pg_backend_pid()::text AS "pid"`,
    `${utcMicros("now()")} AS "started"`,
    `txid_current()::text AS "xid"`,
    `${SYSTEM_IDENTIFIER_SQL} AS "system"`,
  ].join(", "),
);

const settingsRowSchema = z.object({
  pid: z.string(),
  started: z.string(),
  system: z.string().nullable(),
  xid: z.string(),
});

/** What an attempt runs in its transaction; `step` throws once the client stopped waiting. */
type AttemptWork<T> = (tx: DbTransaction, step: () => void) => Promise<T>;

/**
 * Runs `work` in one transaction of ours, an attempt (see the module comment): read committed,
 * its settings, and its session and transaction told to `state` by its first statement. `signal`
 * aborts once the client stopped waiting: no statement is sent after that, its COMMIT included,
 * so the attempt rolls back (unless its COMMIT is already on its way: `state.committing`).
 */
const inAttempt = <T>(signal: AbortSignal, state: AttemptState<T>, work: AttemptWork<T>) => {
  const step = () => {
    signal.throwIfAborted();
  };
  return db.transaction(
    async (tx): Promise<T> => {
      step();
      const [settings] = await tx.execute(ATTEMPT_SETTINGS);
      const opened = settingsRowSchema.parse(settings);
      state.session = sessionOf(opened);
      state.transaction = isTransactionXid(opened.xid)
        ? { identity: identityOf(opened.system, "target:managed"), xid: opened.xid }
        : null;
      const value = await work(tx, step);
      // The last check: past it, the driver sends COMMIT before any timer can run, so an attempt
      // the client stopped waiting for never commits after the caller was told it failed.
      step();
      state.result = { value };
      state.committing = true;
      return value;
    },
    { isolationLevel: "read committed" },
  );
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

const APP = { kind: "app" } satisfies SideTarget;

/**
 * Settles an attempt whose COMMIT was on its way when it failed or was abandoned: from its
 * outcome on our database (`resolveCommit`, on a dedicated connection, within `budgetMs`).
 * Committed, its value; aborted, `cause` (retried like any failure); unknown, a
 * `BookkeepingError` (`commit_unknown`).
 */
const settleCommitting = async <T>(
  state: AttemptState<T>,
  outcome: Settler<T>,
  cause: unknown,
  budgetMs: number,
) => {
  if (!state.result || !state.transaction) {
    outcome.reject(cause);
    return;
  }
  const resolved = await resolveCommit(APP, state.session, state.transaction, budgetMs);
  if (resolved === "committed") {
    outcome.resolve(state.result.value);
  } else if (resolved === "aborted") {
    outcome.reject(cause);
  } else {
    outcome.reject(
      new BookkeepingError(
        "commit_unknown",
        "Our database couldn't confirm a bookkeeping COMMIT.",
        {
          cause,
        },
      ),
    );
  }
};

/** How an attempt whose COMMIT's reply never came is settled (see `runAttempt`). */
type CommitUnanswered =
  /** Resolved within `RESOLVE_BUDGET_MS`, past the deadline: a booking's (retried if aborted). */
  | "resolve"
  /**
   * Resolved only until the attempt's deadline, which fails it however far the resolution got:
   * an intent's, whose source write holds its locks meanwhile (see `recordIntent`).
   */
  | "resolve by the deadline";

/**
 * One attempt running `work` (`inAttempt`) with `deadlineMs` (see the module comment). Past its
 * deadline this stops waiting for it (it sends nothing more and rolls back), and it is ended on
 * the server, so its locks free at once; a lost connection is handled alike. One whose COMMIT was
 * on its way then is resolved as `unanswered` says.
 */
const runAttempt = <T>(work: AttemptWork<T>, deadlineMs: number, unanswered: CommitUnanswered) => {
  const deadlineAt = Date.now() + deadlineMs;
  const bounded = unanswered === "resolve by the deadline";
  const outcome = settler<T>();
  const state: AttemptState<T> = {
    committing: false,
    result: null,
    session: null,
    transaction: null,
  };
  const abandon = new AbortController();
  /** Ending the session on the server, once: the deadline and a lost connection both ask. */
  let ending: Promise<void> | null = null;
  const endSession = (session: ServerSession) => {
    ending ??= endSessionOn(APP, session);
    return ending;
  };
  /** Resolving the COMMIT's outcome, once: the deadline and a failed COMMIT both ask. */
  let resolution: Promise<void> | null = null;
  const resolveOnce = (cause: unknown) => {
    resolution ??= settleCommitting(
      state,
      outcome,
      cause,
      bounded ? Math.max(0, deadlineAt - Date.now()) : RESOLVE_BUDGET_MS,
    );
    return resolution;
  };
  const timer = setTimeout(() => {
    const timeout = timedOut(`The bookkeeping attempt took longer than ${deadlineMs} ms.`);
    abandon.abort(timeout);
    if (state.committing && !bounded) {
      void resolveOnce(timeout);
      return;
    }
    outcome.reject(timeout);
    if (state.session) {
      void endSession(state.session);
    }
  }, deadlineMs);
  const run = async () => {
    try {
      outcome.resolve(await inAttempt(abandon.signal, state, work));
    } catch (error) {
      if (state.committing && isAmbiguousCommitFailure(error)) {
        const resolving = resolveOnce(error);
        if (bounded) {
          // The deadline still fails it, however far the resolution got.
          await resolving;
        }
      } else {
        if (state.session && (abandon.signal.aborted || isLostConnection(error))) {
          await endSession(state.session);
        }
        outcome.reject(error);
      }
    } finally {
      clearTimeout(timer);
    }
  };
  return { outcome: outcome.promise, settled: run() };
};

/**
 * `runAttempt` for a workspace once a slot is free (waiting at most `slotWaitMs`). The attempt
 * holds its slot while its transaction is open; past its deadline this stops waiting for it, but
 * its slot stays taken until the driver gives its connection up, so connections stuck on a broken
 * path stay within the cap.
 */
const attemptInSlot = <T>(organizationId: string, slotWaitMs: number, work: AttemptWork<T>) => {
  const outcome = settler<T>();
  const slotWait = AbortSignal.timeout(slotWaitMs);
  const holdSlot = async () => {
    try {
      await slots.use(
        async () => {
          const attempt = runAttempt(work, ATTEMPT_DEADLINE_MS, "resolve");
          attempt.outcome.then(outcome.resolve).catch(outcome.reject);
          await attempt.settled;
        },
        { key: organizationId, signal: slotWait },
      );
    } catch (error) {
      // Only waiting for a slot fails here: the attempt's own failures settle `outcome` above.
      outcome.reject(
        error === slotWait.reason
          ? timedOut("No bookkeeping slot came free within the budget.")
          : error,
      );
    }
  };
  void holdSlot();
  return outcome.promise;
};

export type AttemptsOutcome<T> =
  | { ok: true; value: T }
  | { cause: unknown; failure: BookkeepingFailure; ok: false };

/**
 * Runs `work` in attempts (`attemptInSlot`), with pauses, until one commits, fails with an error
 * that isn't worth retrying, or the budget (from now) is spent. Never rejects.
 */
const runAttempts = async <T>(
  organizationId: string,
  budgetMs: number,
  work: AttemptWork<T>,
): Promise<AttemptsOutcome<T>> => {
  const deadline = Date.now() + budgetMs;
  let failure: Error = timedOut("The bookkeeping budget was spent before it began.");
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
      return { ok: true, value: await attemptInSlot(organizationId, slotWaitMs, work) };
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      if (!isRetryable(error)) {
        break;
      }
    }
  }
  return { cause: failure, failure: failureOf(failure), ok: false };
};

/**
 * Records a source write's intent (see the module comment), from its `beforeCommit`: one row of
 * `record_write_intent`, whose INSERT takes the write's `seq`, in an attempt of its own (no slot:
 * it holds a connection for milliseconds, and waiting for a booking's slot would hold the source's
 * locks), within `SEQ_DEADLINE_MS`, its resolution included: a COMMIT whose reply never came is
 * resolved only until that deadline, so the source's locks are never held longer. The INSERT
 * locks the object's row (`FOR KEY SHARE`) and inserts only while the object still has the key
 * the plan's ids are in, so a key change either committed before (CONFLICT: nothing is saved) or
 * waits for this write. Any failure fails the source write, which rolls back: a plan over
 * `INTENT_MAX_BYTES` as BAD_REQUEST, the rest as GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE. An
 * intent that landed unseen is dropped by the recovery sweep (its source transaction aborted).
 */
export const recordIntent = async (plan: WritePlan, transaction: WriteContext) => {
  const stored = JSON.stringify(plan);
  if (Buffer.byteLength(stored, "utf-8") > INTENT_MAX_BYTES) {
    throw new ORPCError("BAD_REQUEST", {
      message: "This change is too large to record at once: split it into smaller changes.",
    });
  }
  const attempt = runAttempt(
    async (tx, step) => {
      step();
      const [row] = await tx.execute(sql`INSERT INTO public.record_write_intent
  (write_id, organization_id, object_id, seq, seq_at, source_xid, source_identity, clears, plan, next_attempt_at)
SELECT ${plan.writeId}::uuid, object.organization_id, object.id, nextval('public.record_write_seq'),
  clock_timestamp(), ${transaction.xid}::bigint, ${transaction.identity}, ${clearsRecords(plan)},
  ${stored}::jsonb, now() + make_interval(secs => ${INTENT_LEASE_MS / 1000})
FROM public.object AS object
WHERE object.organization_id = ${plan.organizationId}
  AND object.id = ${plan.objectId}::uuid
  AND to_jsonb(object.primary_key) = ${JSON.stringify(plan.key)}::jsonb
FOR KEY SHARE OF object
RETURNING seq::text AS "seq", ${sql.raw(utcMicros("seq_at"))} AS "at"`);
      if (!row) {
        throw new BookkeepingError("rekeyed", "The object changed before the intent was recorded.");
      }
      return toWriteSeq(writeSeqRowSchema.parse(row));
    },
    SEQ_DEADLINE_MS,
    "resolve by the deadline",
  );
  try {
    return await attempt.outcome;
  } catch (error) {
    // Whatever became of the intent, its source write rolls back: nothing was saved.
    const failure = failureOf(error);
    throw notSaved(error, failure === "unknown" ? "unavailable" : failure);
  }
};

/** Booking `plan`: what one attempt runs (see the module comment). */
const bookPlan =
  (plan: BookkeepingPlan): AttemptWork<Booked> =>
  async (tx, step) => {
    const { objectId, organizationId, writeId } = plan;
    const { at, seq } = plan.seq;
    const live = await lockPlan(tx, plan, step);
    if (live === null) {
      return NOTHING_BOOKED;
    }
    // Read committed: this sees an attempt we lost track of that committed while we waited.
    step();
    const booked = await tx.select().from(recordEvent).where(eq(recordEvent.writeId, writeId));
    if (booked.length > 0) {
      // Booked already (its COMMIT landed, its reply didn't). What a write with a source part
      // dropped is reported again: the cells of its records a clearing event above its seq ended.
      const { dropped } = hasSourcePart(plan)
        ? resolvePlan(plan, {
            liveAttributeIds: live,
            pendingClears: new Map(),
            stored: new Map(),
            tombstoned: await tombstonedRecords(tx, plan, step),
          })
        : NOTHING_BOOKED;
      return {
        ...NOTHING_BOOKED,
        changed: booked.flatMap((row) =>
          row.changes.length > 0 ? [{ changes: row.changes, recordId: row.recordId }] : [],
        ),
        dropped,
        events: booked,
      };
    }
    const tombstoned = await tombstonedRecords(tx, plan, step);
    if (plan.kind === "updated" && !plan.sourcePart && tombstoned.size > 0) {
      // An update of fields we store, of a record a delete ended after it proved it, books
      // nothing (its caller fails it NOT_FOUND, as its source part would have).
      return { ...NOTHING_BOOKED, tombstoned: [...tombstoned] };
    }
    const withCells = plan.records.filter((record) => record.cells.length > 0);
    step();
    const rows = await loadOverlayRows(
      tx,
      organizationId,
      objectId,
      [...new Set(withCells.flatMap((record) => record.cells.map((cell) => cell.attributeId)))],
      withCells.map((record) => record.recordId),
    );
    const resolved = resolvePlan(plan, {
      liveAttributeIds: live,
      pendingClears: await pendingClearsOf(tx, plan, step),
      stored: rows,
      tombstoned,
    });
    await clearOverlayRowsBefore(tx, organizationId, objectId, resolved.cleared, seq, step);
    await writeOverlayRows(tx, organizationId, objectId, resolved.cells, seq, step);
    const events: RecordEventRow[] = [];
    for (let start = 0; start < resolved.events.length; start += EVENT_CHUNK) {
      step();
      events.push(
        ...(await tx
          .insert(recordEvent)
          .values(
            resolved.events.slice(start, start + EVENT_CHUNK).map((event) => ({
              actor: plan.actor,
              changes: event.changes,
              clears: clearsRecords(plan),
              createdAt: sql`${at}::timestamptz`,
              kind: plan.kind,
              message: plan.kind === "comment" ? plan.message : null,
              objectId,
              organizationId,
              recordId: event.recordId,
              seq,
              writeId,
            })),
          )
          .returning()),
      );
    }
    if (hasSourcePart(plan)) {
      step();
      await tx.delete(recordWriteIntent).where(eq(recordWriteIntent.writeId, writeId));
    }
    return {
      changed: resolved.changed,
      dropped: resolved.dropped,
      events,
      inserted: true,
      tombstoned: [...tombstoned],
    };
  };

export interface BookkeepingOptions {
  /** How long it may take, from now: no attempt starts after it. */
  budgetMs: number;
  /** Names the object in logs, e.g. `People (<object id>)`. */
  label: string;
}

export type BookkeepingOutcome =
  | (Booked & { ok: true })
  | { cause: unknown; failure: BookkeepingFailure; ok: false };

/**
 * Books `plan` (see the module comment): attempts, with pauses, until one commits, an error
 * that isn't worth retrying, or the budget is spent. Never rejects. A failure is logged with the
 * write's id, its `seq`, records and overlay attributes (a source write's intent is kept, and
 * the recovery sweep books it).
 */
export const runBookkeeping = async (
  plan: BookkeepingPlan,
  options: BookkeepingOptions,
): Promise<BookkeepingOutcome> => {
  if (isEmptyPlan(plan)) {
    return { ...NOTHING_BOOKED, ok: true };
  }
  const outcome = await runAttempts(plan.organizationId, options.budgetMs, bookPlan(plan));
  if (outcome.ok) {
    return { ...outcome.value, ok: true };
  }
  console.warn(
    `[records] ${options.label}: ${hasSourcePart(plan) ? "saved to the source; its bookkeeping is left to the recovery sweep" : "bookkeeping failed"}`,
    {
      attributeIds: planValueAttributeIds(plan),
      cause: outcome.cause,
      recordIds: plan.records.map((record) => record.recordId),
      seq: plan.seq.seq,
      writeId: plan.writeId,
    },
  );
  return outcome;
};

/**
 * Announces a write its booking inserted (see the module comment): `record.created`,
 * `record.deleted`, or `record.updated` per record with the changes booked. Cell writes and
 * comments announce nothing, so enrichment can't trigger itself. At most once per write, like
 * every workspace event: only the booking that inserted its events announces. A record a later
 * clearing event ended (`tombstoned`: deleted, or created again, after this write) isn't
 * announced: a write booked late never tells listeners about an incarnation that is gone, such as
 * a record deleted after its id was used again.
 */
export const announceBooked = (
  plan: WritePlan,
  booked: Booked,
  target: { object: CrmObject; workspace: WorkspaceContext },
) => {
  if (!booked.inserted) {
    return;
  }
  const { object, workspace } = target;
  const ended = new Set(booked.tombstoned);
  const live = plan.records.map((record) => record.recordId).filter((id) => !ended.has(id));
  if (plan.kind === "created") {
    for (const recordId of live) {
      void emitWorkspaceEvent({ name: "record.created", payload: { object, recordId }, workspace });
    }
  } else if (plan.kind === "deleted" && live.length > 0) {
    void emitWorkspaceEvent({
      name: "record.deleted",
      payload: { object, recordIds: live },
      workspace,
    });
  } else if (plan.kind === "updated") {
    for (const { changes, recordId } of booked.changed) {
      if (!ended.has(recordId)) {
        void emitWorkspaceEvent({
          name: "record.updated",
          payload: { attributeIds: changes.map((change) => change.attributeId), object, recordId },
          workspace,
        });
      }
    }
  }
};

/**
 * Sets the status of cells whose stored status is one of `statuses` (`updateOverlayStatusIf`:
 * a run releasing the cells it still holds), in attempts retried within the budget like a
 * booking (their settings, deadline, slot, resolution): its conditional UPDATE re-checks each
 * cell's status, so a retry is idempotent. It takes the advisory keys an attempt booking those
 * records takes, in the same order, so it never deadlocks with one on the cell rows. Fails like
 * a write without a source part (`notSaved`).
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
  const outcome = await runAttempts(organizationId, BOOKKEEPING_BUDGET_MS, async (tx, step) => {
    await lockKeys(tx, organizationId, objectId, locks, step);
    await updateOverlayStatusIf(tx, organizationId, objectId, writes, statuses, step);
  });
  if (!outcome.ok) {
    throw notSaved(outcome.cause, outcome.failure);
  }
};

/** Runs `work` (statements of the recovery sweep) as one attempt in the workspace's slot. */
export const inSweepAttempt = <T>(organizationId: string, work: AttemptWork<T>) =>
  attemptInSlot(organizationId, BOOKKEEPING_BUDGET_MS, work);
