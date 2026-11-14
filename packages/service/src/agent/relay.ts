// A thread's history comes from its archive, then the eve session it runs on is followed live from
// where the archive ends; an event in both is sent once, by its position. Positions only grow, so a
// browser that reconnects (`lastEventId`) gets only what came after. Its route ends the stream
// before its `maxDuration`, and the browser reconnects where it left off.
import type { ThreadEvent, ThreadStreamEvent } from "@repo/contract/agent/thread-event-schema";
import { db } from "@repo/db/drizzle-client";
import { withEventMeta } from "@orpc/server";
import { setTimeout as sleep } from "node:timers/promises";

import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AgentPlatform } from "./platform";
import { isSessionEnded } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { requireCaller, requireRuntime } from "./runtime";
import { ownThread } from "./sessions";
import { threadHistory } from "./thread-archive";
import type { ThreadPosition } from "./thread-events";
import {
  comparePositions,
  cursorOf,
  parseCursor,
  recordedThreadEvent,
  textStreamer,
} from "./thread-events";

/** How often a thread with no live eve session is read for its next. */
export const NEXT_SESSION_POLL_MS = 2000;

const RECONNECT_MS = 1000;

type LiveRow = Pick<
  AgentSessionRow,
  "deletedAt" | "eveSessionId" | "eveSessionNumber" | "id" | "organizationId" | "principal"
>;

const readThread = (agentSessionId: string): Promise<LiveRow | undefined> =>
  db.query.agentSession.findFirst({
    columns: {
      deletedAt: true,
      eveSessionId: true,
      eveSessionNumber: true,
      id: true,
      organizationId: true,
      principal: true,
    },
    where: { id: agentSessionId },
  });

interface SessionEvent {
  /** None for a text start or delta: it is never recorded. */
  at: ThreadPosition | null;
  event: ThreadEvent;
}

// What the panel shows of one eve session from its line `startIndex`, until it ends or `stop` aborts.
const sessionEvents = async function* sessionEvents(
  platform: AgentPlatform,
  row: LiveRow & { eveSessionId: string },
  startIndex: number,
  stop: AbortSignal,
): AsyncGenerator<SessionEvent> {
  const session = row.eveSessionNumber;
  const streamText = textStreamer(session);
  try {
    for await (const recorded of platform.stream(requireCaller(row), row.eveSessionId, {
      signal: stop,
      startIndex,
    })) {
      const at = { ...recorded.meta.position, session };
      const event = recordedThreadEvent(recorded, at);
      if (event === null) {
        for (const live of streamText(recorded)) {
          yield { at: null, event: live };
        }
      } else {
        yield { at, event };
      }
    }
  } catch (error) {
    if (!stop.aborted && !isSessionEnded(error)) {
      throw error;
    }
  }
};

export interface RelayOptions {
  lastEventId?: string | undefined;
  pollMs?: number;
  signal?: AbortSignal | undefined;
}

// The history, `caughtUp`, then what happens live, until the thread is gone or `signal` aborts. A
// recorded event goes under its cursor, the id a reconnect sends back as `lastEventId`.
export const relayThread = async function* relayThread(
  platform: AgentPlatform,
  agentSessionId: string,
  { lastEventId, pollMs = NEXT_SESSION_POLL_MS, signal }: RelayOptions = {},
): AsyncGenerator<ThreadStreamEvent> {
  const stop = signal ?? new AbortController().signal;
  let sent = parseCursor(lastEventId ?? null);
  const unsent = (at: ThreadPosition) => sent === null || comparePositions(at, sent) > 0;
  try {
    for (const { at, event } of await threadHistory(agentSessionId, sent)) {
      if (unsent(at)) {
        sent = at;
        yield withEventMeta(event, { id: cursorOf(at) });
      }
    }
    yield withEventMeta({ kind: "caughtUp" }, { retry: RECONNECT_MS });
    let followed: string | null = null;
    while (!stop.aborted) {
      const row = await readThread(agentSessionId);
      if (!row || row.deletedAt !== null) {
        return;
      }
      const { eveSessionId } = row;
      if (eveSessionId === null || eveSessionId === followed) {
        // An abort ends the wait early with an AbortError: the loop then stops.
        await sleep(pollMs, undefined, { signal: stop }).catch(() => null);
      } else {
        followed = eveSessionId;
        const startIndex = sent?.session === row.eveSessionNumber ? sent.line : 0;
        const live = { ...row, eveSessionId };
        for await (const { at, event } of sessionEvents(platform, live, startIndex, stop)) {
          if (at === null) {
            yield event;
          } else if (unsent(at)) {
            sent = at;
            yield withEventMeta(event, { id: cursorOf(at) });
          }
        }
      }
    }
  } catch (error) {
    console.error(`[agent] the relay of thread ${agentSessionId} failed`, error);
    throw error;
  }
};

/** Refused before anything streams: anyone's but the person's own thread, a deleted one, AI off. */
export const followThread = async (
  runtime: AgentRuntime | null,
  workspace: WorkspaceContext,
  threadId: string,
  options: RelayOptions,
) => {
  const thread = await ownThread(workspace, threadId);
  return relayThread(requireRuntime(runtime).platform, thread.id, options);
};
