/**
 * Record announcements: what plugins hear about record writes (`record.created`,
 * `record.updated`, `record.deleted`), **at least once**, one per record, each carrying the id of
 * the write's activity event on that record (`eventId`, the same on every delivery).
 *
 * The booking that inserts a write's events marks the ones plugins hear (`record_event.announce_at`;
 * `bookkeeping-plan.ts` says which) in its own transaction, so no event a COMMIT recorded can go
 * unannounced. The mark is a lease (`ANNOUNCE_LEASE_MS`) for the booking's caller, which delivers
 * them after its COMMIT (`announceBooked` after the response, or `deliverBooked` in the recovery
 * sweep): event by event in `seq` order, every listener is called and settles (plugin handlers
 * included, each within its time budget), and each event's mark is cleared once it was delivered,
 * renewing the lease of those still to come when it is half gone. So no event is delivered again
 * while its deliverer runs. A process that stops in between leaves
 * marks; once their lease ran out, the workspace's next recovery sweep (`bookkeeping-recovery.ts`)
 * claims them (`FOR UPDATE SKIP LOCKED`, leased again) and delivers them again
 * (`sweepAnnouncements`). A listener may so hear an event twice (after a crash, or when our
 * database couldn't clear its mark), and never misses one while the workspace is in use:
 * handlers do their work once per `eventId`.
 */
import type { CrmObject } from "@repo/contract/object/object-schema";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, inArray, isNotNull, lt, lte, or, sql } from "@repo/db";
import { recordEvent } from "@repo/db/drizzle-schema";

import type { WorkspaceEvent } from "../plugins/events";
import { emitWorkspaceEvent } from "../plugins/events";
import { scheduleBackground } from "../runs/background";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { ANNOUNCE_LEASE_MS, inWorkspaceAttempt } from "./bookkeeping";
import { isShownChange } from "./bookkeeping-plan";
import { loadWorkspaceObject } from "./bootstrap";
import type { RecordEventRow } from "./dto";
import { toCrmObject } from "./dto";

/** Due announcements one sweep claims. */
const SWEEP_ANNOUNCEMENTS = 50;

/** The workspace event an activity event announces; null for one nobody is told about. */
const announcementOf = (row: RecordEventRow, object: CrmObject): WorkspaceEvent | null => {
  const workspace = createWorkspaceContext({
    actor: row.actor,
    organizationId: row.organizationId,
  });
  const payload = { eventId: row.id, object, recordId: row.recordId };
  switch (row.kind) {
    case "created": {
      return { name: "record.created", payload, workspace };
    }
    case "deleted": {
      return { name: "record.deleted", payload, workspace };
    }
    case "updated": {
      const attributeIds = row.changes.flatMap((change) =>
        isShownChange(change) ? [change.attributeId] : [],
      );
      return { name: "record.updated", payload: { ...payload, attributeIds }, workspace };
    }
    case "comment":
    case "enriched": {
      return null;
    }
    default: {
      const unknownKind: never = row.kind;
      return unknownKind;
    }
  }
};

/**
 * Settles one delivered event: clears its mark, and renews the lease of the events still to come
 * (`rest`) once it is half gone, so none runs out while the delivery runs (one event's listeners
 * settle within a plugin handler's budget, a quarter of the lease). One attempt. Never rejects:
 * a mark it couldn't clear is delivered again by a later sweep.
 */
const settleDelivered = async (
  object: CrmObject,
  row: RecordEventRow,
  rest: readonly RecordEventRow[],
) => {
  const lease = sql`now() + make_interval(secs => ${ANNOUNCE_LEASE_MS / 1000})`;
  const halfGone = and(
    inArray(
      recordEvent.id,
      rest.map((later) => later.id),
    ),
    lt(recordEvent.announceAt, sql`now() + make_interval(secs => ${ANNOUNCE_LEASE_MS / 2000})`),
  );
  try {
    await inWorkspaceAttempt(row.organizationId, async (tx, step) => {
      step();
      await tx
        .update(recordEvent)
        .set({
          announceAt: sql`CASE WHEN ${recordEvent.id} = ${row.id} THEN NULL ELSE ${lease} END`,
        })
        .where(
          and(
            eq(recordEvent.organizationId, row.organizationId),
            isNotNull(recordEvent.announceAt),
            rest.length > 0 ? or(eq(recordEvent.id, row.id), halfGone) : eq(recordEvent.id, row.id),
          ),
        );
    });
  } catch (error) {
    console.warn(
      `[records] ${object.labelPlural} (${object.id}): couldn't mark an announcement delivered; a later sweep delivers it again`,
      error,
    );
  }
};

/**
 * Delivers one object's marked events in `seq` order, each once every listener of the one before
 * settled, settling each as it goes (`settleDelivered`). Never rejects.
 */
const deliver = async (events: readonly RecordEventRow[], object: CrmObject) => {
  const ordered = events.toSorted((a, b) => a.seq - b.seq);
  for (const [index, row] of ordered.entries()) {
    const event = announcementOf(row, object);
    if (event) {
      await emitWorkspaceEvent(event);
    }
    await settleDelivered(object, row, ordered.slice(index + 1));
  }
};

/** A booked write's events still to be announced (see `Booked.events`). */
const markedOf = (events: readonly RecordEventRow[]) =>
  events.filter((row) => row.announceAt !== null);

/** Delivers a booked write's marked events now (the recovery sweep, already in the background). */
export const deliverBooked = (events: readonly RecordEventRow[], object: CrmObject) =>
  deliver(markedOf(events), object);

/** Delivers a booked write's marked events after the current response (`scheduleBackground`). */
export const announceBooked = (events: readonly RecordEventRow[], object: CrmObject) => {
  const marked = markedOf(events);
  if (marked.length > 0) {
    scheduleBackground(
      () => deliver(marked, object),
      `announce a write of ${object.labelPlural} (${object.id})`,
    );
  }
};

/** Claims a workspace's marked events whose lease ran out, leasing them again. */
const claimDue = (organizationId: string, limit: number) =>
  inWorkspaceAttempt(organizationId, async (tx, step) => {
    step();
    const due = tx
      .select({ id: recordEvent.id })
      .from(recordEvent)
      .where(
        and(
          eq(recordEvent.organizationId, organizationId),
          lte(recordEvent.announceAt, sql`now()`),
        ),
      )
      .orderBy(asc(recordEvent.seq))
      .limit(limit)
      .for("update", { skipLocked: true });
    // `= ANY(ARRAY(…))`: the locking subquery runs once (see the intents' claim).
    return await tx
      .update(recordEvent)
      .set({ announceAt: sql`now() + make_interval(secs => ${ANNOUNCE_LEASE_MS / 1000})` })
      .where(sql`${recordEvent.id} = ANY(ARRAY(${due}))`)
      .returning();
  });

/**
 * Delivers again a workspace's announcements whose delivery didn't finish (see the module
 * comment), at most `limit` of them, oldest `seq` first; returns how many it claimed. Events of
 * an object being deleted are skipped (they go with it). Rejects only when our database can't
 * claim them.
 */
export const sweepAnnouncements = async (organizationId: string, limit = SWEEP_ANNOUNCEMENTS) => {
  const claimed = await claimDue(organizationId, limit);
  const byObject = new Map<string, RecordEventRow[]>();
  for (const row of claimed) {
    byObject.set(row.objectId, [...(byObject.get(row.objectId) ?? []), row]);
  }
  for (const [objectId, events] of byObject) {
    let object: CrmObject;
    try {
      const loaded = await loadWorkspaceObject(organizationId, objectId);
      object = toCrmObject(loaded.object, loaded.dataSource);
    } catch (error) {
      if (!(error instanceof ORPCError && error.code === "NOT_FOUND")) {
        console.warn(
          `[records] couldn't load object ${objectId} to announce ${events.length} events again; a later sweep does`,
          error,
        );
      }
      continue;
    }
    await deliver(events, object);
  }
  return claimed.length;
};
