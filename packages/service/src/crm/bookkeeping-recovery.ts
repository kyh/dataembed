/**
 * The recovery sweep: books, or drops, the record writes whose intent (`record_write_intent`, see
 * `bookkeeping.ts`) outlived its request, from what became of their source transaction, and
 * delivers again the announcements a process didn't finish delivering (`announcements.ts`):
 *
 * - the source committed it → it is booked at its own `seq` and time, with its original actor,
 *   and announced once the sweep has settled its intents;
 * - the source rolled it back → its intent is dropped, logged (a write that failed after its
 *   intent);
 * - the outcome is still open (`in progress`, or read from a server in recovery), the source
 *   can't be reached, or booking failed → it is tried again later, backing off from 30 s to an
 *   hour, for as long as it takes: a write the source may have committed is never given up on
 *   because of how often it was tried (`attempts` only sizes the backoff);
 * - the outcome can't be known (`trustedStatus`: older than the source's commit-log horizon,
 *   an id the source never assigned, or the source now answers from another server or timeline
 *   than the write ran on: re-pointed, restored, or failed over to a replica) → it is dropped with
 *   an error log naming the write, never booked on a guess. So is a plan that no longer parses.
 *
 * A sweep claims at most `SWEEP_LIMIT` due intents of one workspace (`FOR UPDATE SKIP LOCKED`,
 * leasing them for `INTENT_LEASE_MS`, so concurrent sweeps never take the same one and one that
 * dies leaves its lease to run out), reads their outcomes on one dedicated connection per source,
 * and releases what it didn't reach by its deadline. Every statement of ours runs in an attempt.
 * A data source's settings page shows how many of its writes wait (`DataSource.pendingWrites`).
 *
 * It runs after the response of every request of the workspace (`scheduleSweep`, at most every
 * `SWEEP_INTERVAL_MS` per workspace and process): the app's pages and `/api/v1` (every oRPC
 * procedure), and every record read or write (MCP, the copilot and plugin runs too). An intent
 * matters while someone uses the workspace, and the first request after its lease ran out books
 * it. No cron: a workspace nobody uses keeps its intents until it is used again.
 */
import { and, asc, eq, lte, sql } from "@repo/db";
import { recordWriteIntent } from "@repo/db/drizzle-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { ORPCError } from "@orpc/server";

import type { CommitAnswer } from "../datasource/postgres/outcome";
import { trustedStatus, utcMicros } from "../datasource/postgres/outcome";
import { scheduleBackground } from "../runs/background";
import { adapterForDataSource } from "./adapters";
import { deliverBooked, sweepAnnouncements } from "./announcements";
import { fromNow, INTENT_LEASE_MS, inWorkspaceAttempt, runBookkeeping } from "./bookkeeping";
import type { BookkeepingPlan } from "./bookkeeping-plan";
import { intentPlanSchema, planValueAttributeIds } from "./bookkeeping-plan";
import { loadWorkspaceObject } from "./bootstrap";
import type { DataSourceRow, ObjectRow, RecordEventRow } from "./dto";
import { toCrmObject } from "./dto";
import { causeOf, objectLogName } from "./write-failures";

/** Due intents one sweep claims. */
const SWEEP_LIMIT = 10;
/** How long one sweep runs; intents it didn't reach by then are released. */
const SWEEP_DEADLINE_MS = 20_000;
/** How long one intent's booking is retried within a sweep. */
const SWEEP_BOOKING_BUDGET_MS = 10_000;
/** Least time between two sweeps of one workspace, per process. */
const SWEEP_INTERVAL_MS = 30_000;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 60 * 60_000;

/** The pause before an intent's next try, after `tries` tries: 30 s, doubling, at most an hour. */
export const intentBackoffMs = (tries: number) =>
  Math.min(BACKOFF_BASE_MS * 2 ** Math.min(Math.max(tries - 1, 0), 7), BACKOFF_MAX_MS);

/** An intent as a sweep claimed it. */
interface ClaimedIntent {
  attempts: number;
  objectId: string;
  plan: unknown;
  seq: number;
  seqAt: string;
  sourceIdentity: string;
  sourceXid: string;
  writeId: string;
}

/** What a sweep did: with intents, and announcements it delivered again. */
interface SweepCounts {
  announced: number;
  backedOff: number;
  booked: number;
  claimed: number;
  dropped: number;
  released: number;
}

const claim = (organizationId: string, limit: number) =>
  inWorkspaceAttempt(organizationId, async (tx, step) => {
    step();
    const due = tx
      .select({ writeId: recordWriteIntent.writeId })
      .from(recordWriteIntent)
      .where(
        and(
          eq(recordWriteIntent.organizationId, organizationId),
          lte(recordWriteIntent.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(recordWriteIntent.nextAttemptAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    // `= ANY(ARRAY(…))`: the locking subquery runs once, as an init plan. Under `IN (…)` the
    // UPDATE may re-run it for a row another sweep changed meanwhile, and so claim more than
    // `limit` rows, some another sweep holds.
    const rows: ClaimedIntent[] = await tx
      .update(recordWriteIntent)
      .set({ nextAttemptAt: fromNow(INTENT_LEASE_MS) })
      .where(sql`${recordWriteIntent.writeId} = ANY(ARRAY(${due}))`)
      .returning({
        attempts: recordWriteIntent.attempts,
        objectId: recordWriteIntent.objectId,
        plan: recordWriteIntent.plan,
        seq: recordWriteIntent.seq,
        seqAt: sql<string>`${sql.raw(utcMicros('"seq_at"'))}`,
        sourceIdentity: recordWriteIntent.sourceIdentity,
        sourceXid: recordWriteIntent.sourceXid,
        writeId: recordWriteIntent.writeId,
      });
    return rows;
  });

/** Runs one statement of the sweep on an intent, as an attempt. */
const onIntent = (organizationId: string, writeId: string, change: "delete" | "release") =>
  inWorkspaceAttempt(organizationId, async (tx, step) => {
    step();
    const intent = eq(recordWriteIntent.writeId, writeId);
    await (change === "delete"
      ? tx.delete(recordWriteIntent).where(intent)
      : tx
          .update(recordWriteIntent)
          .set({ nextAttemptAt: sql`now()` })
          .where(intent));
  });

/** What the sweep tells the log about an intent it gives up on. */
const describe = (intent: ClaimedIntent) => {
  const parsed = intentPlanSchema.safeParse(intent.plan);
  return {
    attributeIds: parsed.success ? planValueAttributeIds(parsed.data) : [],
    objectId: intent.objectId,
    recordIds: parsed.success ? parsed.data.records.map((record) => record.recordId) : [],
    seq: intent.seq,
    sourceXid: intent.sourceXid,
    writeId: intent.writeId,
  };
};

/** One sweep's work on a workspace's claimed intents. */
const createSweep = (organizationId: string, deadline: number) => {
  const counts: SweepCounts = {
    announced: 0,
    backedOff: 0,
    booked: 0,
    claimed: 0,
    dropped: 0,
    released: 0,
  };

  /**
   * Drops an intent, logged: as information when its source transaction rolled back (the write
   * failed after its intent: nothing to record), as an error when its outcome can't be known or
   * its plan doesn't parse (`why`).
   */
  const drop = async (intent: ClaimedIntent, why: { error: string } | "rolled back") => {
    await onIntent(organizationId, intent.writeId, "delete");
    counts.dropped += 1;
    if (why === "rolled back") {
      console.info(
        "[records] dropped a record write's intent: its source transaction rolled back",
        describe(intent),
      );
    } else {
      console.error(
        `[records] dropped a record write's bookkeeping: ${why.error}`,
        describe(intent),
      );
    }
  };

  /** One more try that didn't settle it: tried again after a backoff, however many tries. */
  const backOff = async (intent: ClaimedIntent, cause: string) => {
    const tries = intent.attempts + 1;
    await inWorkspaceAttempt(organizationId, async (tx, step) => {
      step();
      await tx
        .update(recordWriteIntent)
        .set({
          attempts: tries,
          lastError: cause,
          nextAttemptAt: fromNow(intentBackoffMs(tries)),
        })
        .where(eq(recordWriteIntent.writeId, intent.writeId));
    });
    counts.backedOff += 1;
  };

  const release = async (intent: ClaimedIntent) => {
    await onIntent(organizationId, intent.writeId, "release");
    counts.released += 1;
  };

  /**
   * What the sweep booked, to announce once its intents are settled (`announce`): a slow listener
   * then holds neither a source's connection nor the intents not reached yet.
   */
  const booked: { events: RecordEventRow[]; object: CrmObject }[] = [];

  /** Announces what the sweep booked (see `booked`). Never rejects. */
  const announce = async () => {
    for (const { events, object } of booked.splice(0)) {
      await deliverBooked(events, object);
    }
  };

  /** Books a committed write's plan, at its own seq and time; it is announced later. */
  const book = async (
    intent: ClaimedIntent,
    plan: BookkeepingPlan,
    target: { object: ObjectRow; source: DataSourceRow },
  ) => {
    const outcome = await runBookkeeping(plan, {
      budgetMs: SWEEP_BOOKING_BUDGET_MS,
      label: objectLogName(target.object),
    });
    if (!outcome.ok) {
      await backOff(intent, `booking failed: ${causeOf(outcome.cause)}`);
      return;
    }
    counts.booked += 1;
    booked.push({
      events: outcome.events,
      object: toCrmObject(target.object, target.source),
    });
  };

  /** Settles one intent from its source transaction's state (see the module comment). */
  const settle = async (
    intent: ClaimedIntent,
    answer: CommitAnswer,
    target: { object: ObjectRow; source: DataSourceRow },
  ) => {
    const parsed = intentPlanSchema.safeParse(intent.plan);
    if (!parsed.success) {
      await drop(intent, { error: `its plan doesn't parse (${parsed.error.message})` });
      return;
    }
    const trusted = trustedStatus(answer, intent.sourceIdentity);
    switch (trusted.status) {
      case "unknowable": {
        await drop(intent, {
          error: `whether its source transaction committed can't be known: ${trusted.why}`,
        });
        return;
      }
      case "committed": {
        await book(intent, { ...parsed.data, seq: { at: intent.seqAt, seq: intent.seq } }, target);
        return;
      }
      case "aborted": {
        await drop(intent, "rolled back");
        return;
      }
      case "in progress":
      case "retry": {
        await backOff(
          intent,
          `the source transaction is ${trusted.status === "retry" ? "read from a server in recovery" : "still in progress"}`,
        );
        return;
      }
      default: {
        const unknownStatus: never = trusted;
        return unknownStatus;
      }
    }
  };

  /** Settles the intents of one source on one dedicated connection, until the deadline. */
  const sweepSource = async (
    source: DataSourceRow,
    intents: readonly { intent: ClaimedIntent; object: ObjectRow }[],
  ) => {
    const pending = [...intents];
    const backOffRest = async (cause: string) => {
      for (const { intent } of pending.splice(0)) {
        await backOff(intent, cause);
      }
    };
    try {
      await adapterForDataSource(source).checkCommits(async (check) => {
        while (pending.length > 0 && Date.now() < deadline) {
          const [next] = pending;
          if (!next) {
            return;
          }
          let answer: CommitAnswer;
          try {
            answer = await check(next.intent.sourceXid);
          } catch (error) {
            // The source can't be reached: no other connect for its intents in this sweep.
            await backOffRest(`the source couldn't be reached: ${causeOf(error)}`);
            return;
          }
          pending.shift();
          await settle(next.intent, answer, { object: next.object, source });
        }
      });
    } catch (error) {
      await backOffRest(
        error instanceof ORPCError
          ? error.message
          : `the source couldn't be opened: ${causeOf(error)}`,
      );
    }
    for (const { intent } of pending) {
      await release(intent);
    }
  };

  /** The claimed intents by source; those whose object is gone are dropped with it. */
  const bySource = async (intents: readonly ClaimedIntent[]) => {
    const groups = new Map<
      string,
      { intents: { intent: ClaimedIntent; object: ObjectRow }[]; source: DataSourceRow }
    >();
    // Each object is loaded once, however many of its intents were claimed.
    const objects = new Map<string, ReturnType<typeof loadWorkspaceObject>>();
    for (const intent of intents) {
      const loading =
        objects.get(intent.objectId) ?? loadWorkspaceObject(organizationId, intent.objectId);
      objects.set(intent.objectId, loading);
      try {
        const { dataSource, object } = await loading;
        const group = groups.get(dataSource.id) ?? { intents: [], source: dataSource };
        group.intents.push({ intent, object });
        groups.set(dataSource.id, group);
      } catch (error) {
        if (error instanceof ORPCError && error.code === "NOT_FOUND") {
          // The object is being deleted: its cascade takes the intent with it.
          continue;
        }
        await backOff(intent, `its object couldn't be loaded: ${causeOf(error)}`);
      }
    }
    return [...groups.values()];
  };

  return { announce, bySource, counts, release, sweepSource };
};

/**
 * Sweeps one workspace's due intents (see the module comment). Never rejects: a sweep that
 * can't reach our database is logged and tried again by a later one.
 */
export const sweepIntents = async (
  organizationId: string,
  { deadlineMs = SWEEP_DEADLINE_MS, limit = SWEEP_LIMIT } = {},
): Promise<SweepCounts> => {
  const deadline = Date.now() + deadlineMs;
  const sweep = createSweep(organizationId, deadline);
  try {
    const claimed = await claim(organizationId, limit);
    sweep.counts.claimed = claimed.length;
    for (const group of await sweep.bySource(claimed)) {
      if (Date.now() >= deadline) {
        for (const { intent } of group.intents) {
          await sweep.release(intent);
        }
        continue;
      }
      await sweep.sweepSource(group.source, group.intents);
    }
    await sweep.announce();
    sweep.counts.announced = await sweepAnnouncements(organizationId);
    const { announced, backedOff, booked, dropped, released } = sweep.counts;
    if (claimed.length > 0 || announced > 0) {
      console.info(
        `[records] swept record write intents of ${organizationId}: claimed ${claimed.length}, booked ${booked}, dropped ${dropped}, backed off ${backedOff}, released ${released}; announced ${announced} again`,
      );
    }
  } catch (error) {
    console.warn(`[records] couldn't sweep the record write intents of ${organizationId}`, error);
  }
  return sweep.counts;
};

/** When each workspace was last swept in this process. */
const lastSweptAt = new Map<string, number>();

/**
 * Sweeps a workspace's due intents after the current response (`scheduleBackground`), at most
 * once per `SWEEP_INTERVAL_MS` per workspace and process. Called by every request of the
 * workspace (see the module comment).
 */
export const scheduleSweep = (organizationId: string) => {
  const now = Date.now();
  const last = lastSweptAt.get(organizationId);
  if (last !== undefined && now - last < SWEEP_INTERVAL_MS) {
    return;
  }
  for (const [workspace, at] of lastSweptAt) {
    if (now - at >= SWEEP_INTERVAL_MS) {
      lastSweptAt.delete(workspace);
    }
  }
  lastSweptAt.set(organizationId, now);
  scheduleBackground(async () => {
    await sweepIntents(organizationId);
  }, `sweep the record write intents of ${organizationId}`);
};
