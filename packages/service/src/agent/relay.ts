// Opens the live stream before reading the history, since it carries only what happens after it
// opens; an event in both is sent once. It closes before the route's time runs out, so the browser
// reconnects where it left off (`Last-Event-ID`).
import { THREAD_EVENTS_READY } from "@repo/contract/agent/thread-event-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { threadRefInput } from "@repo/contract/agent/agent-schema";
import { ORPCError } from "@orpc/server";

import { orpcErrorResponse, orpcErrorResponseOf } from "../error-status";
import { createORPCContext } from "../orpc-context";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import type { AgentEvent, AgentPlatform } from "./platform";
import { AgentPlatformError } from "./platform";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime, requireRuntime } from "./runtime";
import { ownThread, platformSessionOf } from "./sessions";
import { toThreadEvent } from "./thread-events";

/** A comment this often keeps proxies from closing a quiet connection. */
const HEARTBEAT_MS = 15_000;

/** Closed this long after it opens, inside the route's `maxDuration` (300 s), to be reopened. */
export const RELAY_MAX_MS = 280_000;

const RECONNECT_MS = 1000;

const SSE_HEADERS = {
  "cache-control": "no-cache, no-transform",
  "content-type": "text/event-stream; charset=utf-8",
  "x-accel-buffering": "no",
};

const encoder = new TextEncoder();

const frame = (event: ThreadEvent) =>
  `${"id" in event ? `id: ${event.id}\n` : ""}data: ${JSON.stringify(event)}\n\n`;

const recordedId = (event: AgentEvent) => ("id" in event ? event.id : null);

/**
 * What we send streams twice under one id, queued then processed (a custom tool result once), so
 * the processed echo is never news. Live after a reopen it may be the echo of one queued before the
 * browser's last event, which isn't in `sent`: relayed, its id would move `Last-Event-ID` back.
 */
const isProcessedEcho = (event: AgentEvent): boolean => {
  switch (event.kind) {
    case "userMessage":
    case "systemMessage":
    case "toolConfirmation": {
      return event.processedAt !== null;
    }
    case "other": {
      return event.type === "user.interrupt" && event.processedAt !== null;
    }
    default: {
      return false;
    }
  }
};

/**
 * What the browser hasn't seen, oldest first. A reopen reads newest first, back to `lastEventId`,
 * so it costs only what was missed; an id the history no longer has replays all of it.
 */
const unseenHistory = async (
  platform: AgentPlatform,
  sessionId: string,
  lastEventId: string | null,
): Promise<AgentEvent[]> => {
  const order = lastEventId === null ? "asc" : "desc";
  const unseen: AgentEvent[] = [];
  for await (const event of platform.listEvents(sessionId, { order })) {
    if (lastEventId !== null && recordedId(event) === lastEventId) {
      break;
    }
    unseen.push(event);
  }
  return order === "desc" ? unseen.toReversed() : unseen;
};

export interface RelayOptions {
  lastEventId?: string | null;
  maxMs?: number;
  signal?: AbortSignal;
}

/** Resolves once the live stream is open: a session that can't stream fails before any byte. */
export const openThreadRelay = async (
  platform: AgentPlatform,
  sessionId: string,
  { lastEventId = null, maxMs = RELAY_MAX_MS, signal }: RelayOptions = {},
): Promise<ReadableStream<Uint8Array>> => {
  const closing = new AbortController();
  const timeout = AbortSignal.timeout(maxMs);
  const stop = AbortSignal.any(
    signal ? [closing.signal, timeout, signal] : [closing.signal, timeout],
  );
  const live = await platform.streamEvents(sessionId, { previews: true, signal: stop });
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
      heartbeat = setInterval(() => send(": keepalive\n\n"), HEARTBEAT_MS);
      const sent = new Set<string>();
      const relay = (event: AgentEvent) => {
        const id = recordedId(event);
        if (id !== null) {
          if (sent.has(id)) {
            return;
          }
          sent.add(id);
        }
        const shown = toThreadEvent(event);
        if (shown) {
          send(frame(shown));
        }
      };
      try {
        send(`retry: ${RECONNECT_MS}\n\n`);
        for (const event of await unseenHistory(platform, sessionId, lastEventId)) {
          relay(event);
        }
        send(`event: ${THREAD_EVENTS_READY}\ndata: {}\n\n`);
        for await (const event of live) {
          if (!isProcessedEcho(event)) {
            relay(event);
          }
        }
        if (!cancelled) {
          controller.close();
        }
      } catch (error) {
        console.error(`[agent] the relay of session ${sessionId} failed`, error);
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
  if (cause instanceof ORPCError) {
    return orpcErrorResponseOf(cause);
  }
  if (cause instanceof AgentPlatformError) {
    return cause.failure === "notFound"
      ? orpcErrorResponse("NOT_FOUND", "This conversation has ended. Start a new one.")
      : orpcErrorResponse(
          "SERVICE_UNAVAILABLE",
          "The copilot's platform didn't answer. Try again.",
        );
  }
  throw cause;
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
      return orpcErrorResponse("UNAUTHORIZED", "Sign in to follow a copilot conversation.");
    }
    const workspace = await resolveWorkspace(principal, params.workspace);
    const ref = threadRefInput.safeParse(params);
    if (!ref.success) {
      return orpcErrorResponse("NOT_FOUND", "No such conversation.");
    }
    const sessionId = platformSessionOf(await ownThread(workspace, ref.data.thread));
    const body = await openThreadRelay(requireRuntime(runtime).platform, sessionId, {
      lastEventId: request.headers.get("last-event-id"),
      signal: request.signal,
    });
    return new Response(body, { headers: SSE_HEADERS });
  } catch (error) {
    return refusalOf(error);
  }
};
