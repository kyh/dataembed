// A thread's history comes from its archive, then the eve session it runs on is followed live from
// where the archive ends; an event in both is sent once, by its position. Positions only grow, so a
// browser that reconnects (`Last-Event-ID`) gets only what came after. The relay closes before
// the route's time runs out, and the browser reconnects where it left off.
import { THREAD_EVENTS_READY } from "@repo/contract/agent/thread-event-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { threadRefInput } from "@repo/contract/agent/agent-schema";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";
import { setTimeout as sleep } from "node:timers/promises";

import { orpcErrorResponse, orpcErrorResponseOf } from "../error-status";
import { createORPCContext } from "../orpc-context";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import type { AgentPlatform } from "./platform";
import { AgentPlatformError, agentPlatformClientError, isSessionEnded } from "./platform";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
import { deploymentAgentRuntime, requireCaller, requireRuntime } from "./runtime";
import { ownThread } from "./sessions";
import type { ArchivedEvent } from "./thread-archive";
import { threadHistory } from "./thread-archive";
import type { ThreadPosition } from "./thread-events";
import {
  comparePositions,
  cursorOf,
  parseCursor,
  recordedThreadEvent,
  textStreamer,
} from "./thread-events";

/** A comment this often keeps proxies from closing a quiet connection. */
const HEARTBEAT_MS = 15_000;

/** Closed this long after it opens, inside the route's `maxDuration` (300 s), to be reopened. */
export const RELAY_MAX_MS = 280_000;

/** How often a thread with no live eve session is read for its next. */
export const NEXT_SESSION_POLL_MS = 2000;

const RECONNECT_MS = 1000;

const SSE_HEADERS = {
  "cache-control": "no-cache, no-transform",
  "content-type": "text/event-stream; charset=utf-8",
  "x-accel-buffering": "no",
};

const encoder = new TextEncoder();

const frame = (event: ThreadEvent, id?: string) =>
  `${id === undefined ? "" : `id: ${id}\n`}data: ${JSON.stringify(event)}\n\n`;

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

export interface RelayOptions {
  lastEventId?: string | null;
  maxMs?: number;
  pollMs?: number;
  signal?: AbortSignal;
}

export const openThreadRelay = (
  platform: AgentPlatform,
  agentSessionId: string,
  {
    lastEventId = null,
    maxMs = RELAY_MAX_MS,
    pollMs = NEXT_SESSION_POLL_MS,
    signal,
  }: RelayOptions = {},
): ReadableStream<Uint8Array> => {
  const closing = new AbortController();
  const timeout = AbortSignal.timeout(maxMs);
  const stop = AbortSignal.any(
    signal ? [closing.signal, timeout, signal] : [closing.signal, timeout],
  );
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  /** The browser cancelled the body: nothing more may be enqueued, closed or errored. */
  let cancelled = false;

  return new ReadableStream<Uint8Array>({
    cancel: () => {
      cancelled = true;
      closing.abort();
      clearInterval(heartbeat);
    },
    start: async (controller) => {
      const send = (text: string) => {
        if (!cancelled && !stop.aborted) {
          controller.enqueue(encoder.encode(text));
        }
      };
      let sent: ThreadPosition | null = parseCursor(lastEventId);
      const relay = ({ at, event }: ArchivedEvent) => {
        if (sent === null || comparePositions(at, sent) > 0) {
          sent = at;
          send(frame(event, cursorOf(at)));
        }
      };

      const follow = async (row: LiveRow & { eveSessionId: string }) => {
        const session = row.eveSessionNumber;
        const streamText = textStreamer(session);
        const startIndex = sent?.session === session ? sent.line : 0;
        const events = platform.stream(requireCaller(row), row.eveSessionId, {
          signal: stop,
          startIndex,
        });
        try {
          for await (const recorded of events) {
            const at = { ...recorded.meta.position, session };
            const event = recordedThreadEvent(recorded, at);
            if (event === null) {
              for (const live of streamText(recorded)) {
                send(frame(live));
              }
            } else {
              relay({ at, event });
            }
          }
        } catch (error) {
          if (!stop.aborted && !isSessionEnded(error)) {
            throw error;
          }
        }
      };

      heartbeat = setInterval(() => send(": keepalive\n\n"), HEARTBEAT_MS);
      try {
        send(`retry: ${RECONNECT_MS}\n\n`);
        for (const archived of await threadHistory(agentSessionId, sent)) {
          relay(archived);
        }
        send(`event: ${THREAD_EVENTS_READY}\ndata: {}\n\n`);
        let followed: string | null = null;
        while (!stop.aborted) {
          const row = await readThread(agentSessionId);
          if (!row || row.deletedAt !== null) {
            break;
          }
          const { eveSessionId } = row;
          if (eveSessionId === null || eveSessionId === followed) {
            // An abort ends the wait early with an AbortError: the loop then stops.
            await sleep(pollMs, undefined, { signal: stop }).catch(() => null);
          } else {
            followed = eveSessionId;
            await follow({ ...row, eveSessionId });
          }
        }
        if (!cancelled) {
          controller.close();
        }
      } catch (error) {
        console.error(`[agent] the relay of thread ${agentSessionId} failed`, error);
        if (!cancelled) {
          controller.error(error);
        }
      } finally {
        clearInterval(heartbeat);
        closing.abort();
      }
    },
  });
};

const refusalOf = (cause: unknown) => {
  const error = cause instanceof AgentPlatformError ? agentPlatformClientError(cause) : cause;
  if (error instanceof ORPCError) {
    return orpcErrorResponseOf(error);
  }
  throw error;
};

/** Anyone but the thread's person, still a member, is refused before the thread is looked up. */
export const serveThreadEvents = async (
  request: Request,
  params: { thread: string; workspace: string },
  runtime: AgentRuntime | null = deploymentAgentRuntime(),
): Promise<Response> => {
  try {
    const { principal } = await createORPCContext({ headers: request.headers });
    if (principal.kind !== "session") {
      return orpcErrorResponse("UNAUTHORIZED", "Sign in to follow a copilot thread.");
    }
    const workspace = await resolveWorkspace(principal, params.workspace);
    const ref = threadRefInput.safeParse(params);
    if (!ref.success) {
      return orpcErrorResponse("NOT_FOUND", "No such thread.");
    }
    const thread = await ownThread(workspace, ref.data.thread);
    const body = openThreadRelay(requireRuntime(runtime).platform, thread.id, {
      lastEventId: request.headers.get("last-event-id"),
      signal: request.signal,
    });
    return new Response(body, { headers: SSE_HEADERS });
  } catch (error) {
    return refusalOf(error);
  }
};
