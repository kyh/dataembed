// A thread's history as the panel shows it, since eve deletes an ended session's own. The hooks
// archive each event as eve records it (`apps/web/agent/hooks/record.ts`); a hook runs at most
// once, so a session's stream is copied whole before the thread leaves it. Like activity values, it
// is cleared after `ACTIVITY_VALUES_KEPT_DAYS`: what the agent read belongs in the customer's
// database.
import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { and, asc, eq, lt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { threadEvent } from "@repo/db/drizzle-schema";

import type { AgentCaller, AgentPlatform } from "./platform";
import type { ThreadPosition } from "./thread-events";
import { recordedThreadEvent } from "./thread-events";

export interface ArchivedEvent {
  at: ThreadPosition;
  event: ThreadEvent;
}

interface Thread {
  id: string;
  organizationId: string;
}

export const archiveThreadEvents = async (thread: Thread, events: readonly ArchivedEvent[]) => {
  if (events.length === 0) {
    return;
  }
  await db
    .insert(threadEvent)
    .values(
      events.map(({ at, event }) => ({
        agentSessionId: thread.id,
        eveSessionNumber: at.session,
        event,
        index: at.index,
        line: at.line,
        organizationId: thread.organizationId,
      })),
    )
    .onConflictDoNothing();
};

/** A thread's next message waits on this read, inside its rotation's transaction. */
const ARCHIVE_READ_MS = 10_000;

/**
 * Archives what eve recorded of one of the thread's sessions that no hook did. A read that fails
 * partway, or runs out of time, still archives what it read: eve deletes an ended session's own
 * copy.
 */
export const archiveEveSession = async (
  platform: AgentPlatform,
  caller: AgentCaller,
  eveSessionId: string,
) => {
  const events: ArchivedEvent[] = [];
  const read = { follow: false, signal: AbortSignal.timeout(ARCHIVE_READ_MS) };
  try {
    for await (const recorded of platform.stream(caller, eveSessionId, read)) {
      const at = { ...recorded.meta.position, session: caller.eveSessionNumber };
      const event = recordedThreadEvent(recorded, at);
      if (event !== null) {
        events.push({ at, event });
      }
    }
  } finally {
    await archiveThreadEvents(
      { id: caller.agentSessionId, organizationId: caller.organizationId },
      events,
    );
  }
};

const positionOf = (row: typeof threadEvent.$inferSelect): ThreadPosition => ({
  index: row.index,
  line: row.line,
  session: row.eveSessionNumber,
});

/** Oldest first, after `after` when given. */
export const threadHistory = async (
  agentSessionId: string,
  after: ThreadPosition | null,
): Promise<ArchivedEvent[]> => {
  const rows = await db
    .select()
    .from(threadEvent)
    .where(
      and(
        eq(threadEvent.agentSessionId, agentSessionId),
        after === null
          ? undefined
          : sql`(${threadEvent.eveSessionNumber}, ${threadEvent.line}, ${threadEvent.index}) > (${after.session}, ${after.line}, ${after.index})`,
      ),
    )
    .orderBy(asc(threadEvent.eveSessionNumber), asc(threadEvent.line), asc(threadEvent.index));
  return rows.map((row) => ({ at: positionOf(row), event: row.event }));
};

export interface TranscriptEntry {
  id: string;
  role: "assistant" | "user";
  text: string;
}

const transcriptRole = (role: "agent" | "person"): TranscriptEntry["role"] =>
  role === "person" ? "user" : "assistant";

/** What a thread's new eve session reads first: its messages so far, as user and assistant turns. */
export const threadTranscript = async (agentSessionId: string): Promise<TranscriptEntry[]> => {
  const history = await threadHistory(agentSessionId, null);
  return history.flatMap(({ event }) =>
    event.kind === "message" && event.text.trim() !== ""
      ? [{ id: event.id, role: transcriptRole(event.role), text: event.text }]
      : [],
  );
};

export const pruneThreadEvents = async (now: Date) => {
  const cutoff = new Date(now.getTime() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);
  const pruned = await db
    .delete(threadEvent)
    .where(lt(threadEvent.createdAt, cutoff))
    .returning({ line: threadEvent.line });
  return pruned.length;
};
