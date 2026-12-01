import { setTimeout as sleep } from "node:timers/promises";

import { withEventMeta } from "@orpc/server";
import { pollWhile } from "@repo/contract/poll-while";
import type { ThreadEvent, ThreadStreamEvent } from "@repo/contract/thread/thread-event-schema";
import { db } from "@repo/db/drizzle-client";

import type { AgentPlatform } from "../agent/platform.ts";
import { isEveSessionEnded } from "../agent/platform.ts";
import type { AgentRuntime, AgentSessionRow } from "../agent/runtime.ts";
import { callerOf, requireRuntime } from "../agent/runtime.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { threadHistory } from "./thread-archive.ts";
import type { ThreadPosition } from "./thread-events.ts";
import {
  comparePositions,
  cursorOf,
  parseCursor,
  recordedThreadEvent,
  textStreamer,
} from "./thread-events.ts";
import { ownThread } from "./threads.ts";

const NEXT_SESSION_POLL_MS = 2000;

const RECONNECT_MS = 1000;

type LiveRow = Pick<
  AgentSessionRow,
  "deletedAt" | "eveSessionId" | "eveSessionNumber" | "id" | "userId" | "workspaceId"
>;

const readThread = (agentSessionId: string) =>
  db.query.agentSessions.findFirst({
    columns: {
      deletedAt: true,
      eveSessionId: true,
      eveSessionNumber: true,
      id: true,
      userId: true,
      workspaceId: true,
    },
    where: { id: agentSessionId },
  });

interface SessionEvent {
  at: ThreadPosition | null;
  event: ThreadEvent;
}

const sessionEvents = async function* sessionEvents(
  platform: AgentPlatform,
  row: LiveRow & { eveSessionId: string },
  startIndex: number,
  stop: AbortSignal,
) {
  const session = row.eveSessionNumber;
  const streamText = textStreamer(session);

  try {
    for await (const recorded of platform.stream(callerOf(row), row.eveSessionId, {
      signal: stop,
      startIndex,
    })) {
      const at = { ...recorded.meta.position, session };
      const event = recordedThreadEvent(recorded, at);

      if (event === null) {
        for (const live of streamText(recorded)) {
          yield { at: null, event: live } satisfies SessionEvent;
        }
      } else {
        yield { at, event } satisfies SessionEvent;
      }
    }
  } catch (error) {
    if (!stop.aborted && !isEveSessionEnded(error)) {
      throw error;
    }
  }
};

export interface RelayOptions {
  lastEventId?: string | undefined;
  pollMs?: number;
  signal?: AbortSignal | undefined;
}

export const relayThread = async function* relayThread(
  platform: AgentPlatform,
  agentSessionId: string,
  { lastEventId, pollMs = NEXT_SESSION_POLL_MS, signal }: RelayOptions = {},
) {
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

    yield withEventMeta({ kind: "caughtUp" } satisfies ThreadStreamEvent, { retry: RECONNECT_MS });
    let followed: string | null = null;

    const rows = pollWhile(
      () => !stop.aborted,
      async () => await readThread(agentSessionId),
    );

    for await (const row of rows) {
      if (!row || row.deletedAt !== null) {
        return;
      }

      const { eveSessionId } = row;

      if (eveSessionId === null || eveSessionId === followed) {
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
