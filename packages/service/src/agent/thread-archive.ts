import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { and, asc, eq, lt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { threadEvent } from "@repo/db/drizzle-schema";

import type { ThreadPosition } from "./thread-events";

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

const positionOf = (row: typeof threadEvent.$inferSelect) => ({
  index: row.index,
  line: row.line,
  session: row.eveSessionNumber,
});

/** Oldest first, after `after` when given. */
export const threadHistory = async (agentSessionId: string, after: ThreadPosition | null) => {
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

const transcriptRole = (role: "agent" | "person") =>
  (role === "person" ? "user" : "assistant") satisfies TranscriptEntry["role"];

/** What a thread's new eve session reads first: its messages so far, as user and assistant turns. */
export const threadTranscript = async (agentSessionId: string) => {
  const history = await threadHistory(agentSessionId, null);

  return history.flatMap(({ event }) =>
    event.kind === "message" && event.text.trim() !== ""
      ? [
          {
            id: event.id,
            role: transcriptRole(event.role),
            text: event.text,
          } satisfies TranscriptEntry,
        ]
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
