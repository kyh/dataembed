import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";
import { and, asc, eq, lt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { threadEvents } from "@repo/db/drizzle-schema";

import type { ThreadPosition } from "./thread-events.ts";

export interface ArchivedEvent {
  at: ThreadPosition;
  event: ThreadEvent;
}

interface ArchivedThread {
  id: string;
  workspaceId: string;
}

export const archiveThreadEvents = async (
  thread: ArchivedThread,
  events: readonly ArchivedEvent[],
) => {
  if (events.length === 0) {
    return;
  }

  await db
    .insert(threadEvents)
    .values(
      events.map(({ at, event }) => ({
        agentSessionId: thread.id,
        eveSessionNumber: at.session,
        event,
        index: at.index,
        line: at.line,
        workspaceId: thread.workspaceId,
      })),
    )
    .onConflictDoNothing();
};

const positionOf = (row: typeof threadEvents.$inferSelect) => ({
  index: row.index,
  line: row.line,
  session: row.eveSessionNumber,
});

/** Oldest first, after `after` when given. */
export const threadHistory = async (agentSessionId: string, after: ThreadPosition | null) => {
  const rows = await db
    .select()
    .from(threadEvents)
    .where(
      and(
        eq(threadEvents.agentSessionId, agentSessionId),
        after === null
          ? undefined
          : sql`(${threadEvents.eveSessionNumber}, ${threadEvents.line}, ${threadEvents.index}) > (${after.session}, ${after.line}, ${after.index})`,
      ),
    )
    .orderBy(asc(threadEvents.eveSessionNumber), asc(threadEvents.line), asc(threadEvents.index));

  return rows.map((row) => ({ at: positionOf(row), event: row.event }));
};

export interface TranscriptEntry {
  id: string;
  role: "assistant" | "user";
  text: string;
}

const transcriptRole = (role: "agent" | "user") =>
  (role === "user" ? "user" : "assistant") satisfies TranscriptEntry["role"];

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

export const pruneThreadEvents = async (now: Date, workspaceId?: string) => {
  const cutoff = new Date(now.getTime() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);

  const pruned = await db
    .delete(threadEvents)
    .where(
      and(
        workspaceId === undefined ? undefined : eq(threadEvents.workspaceId, workspaceId),
        lt(threadEvents.createdAt, cutoff),
      ),
    )
    .returning({ line: threadEvents.line });

  return pruned.length;
};
