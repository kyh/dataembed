/**
 * The relay: a copilot thread's events as server-sent events for its person's panel
 * (`GET /api/agent/<workspace>/threads/<thread>/events`). It opens the session's live stream
 * first, since it carries only what happens after it opens, then sends the history (after the
 * `Last-Event-ID` a reconnect names), `THREAD_EVENTS_READY`, and the live events, each event once
 * though the two overlap. Every event is a `ThreadEvent` (`thread-events.ts`), with the platform's
 * id as its SSE id. Comments keep the connection open while nothing happens, and it closes before
 * the route's time runs out, so the browser reconnects where it left off.
 */
import { THREAD_EVENTS_READY } from "@repo/contract/agent/thread-event-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { threadRefInput } from "@repo/contract/agent/agent-schema";
import { ORPCError } from "@orpc/server";

import { ERROR_STATUS_MAP } from "../error-status";
import { createORPCContext } from "../orpc-context";
import { resolveWorkspace } from "../workspace/resolve-workspace";
import { AGENT_UNAVAILABLE_MESSAGE } from "./availability";
import type { AgentEvent, AgentPlatform } from "./platform";
import { AgentPlatformError } from "./platform";
import { deploymentAgentRuntime } from "./runtime";
import { ownThread, platformSessionOf } from "./sessions";
import { toThreadEvent } from "./thread-events";

/** A comment this often keeps proxies from closing a quiet connection. */
const HEARTBEAT_MS = 15_000;

/** Closed this long after it opens, inside the route's `maxDuration` (300 s), to be reopened. */
export const RELAY_MAX_MS = 280_000;

/** How soon the browser reconnects once the relay closes. */
const RECONNECT_MS = 1000;

const SSE_HEADERS = {
  "cache-control": "no-cache, no-transform",
  "content-type": "text/event-stream; charset=utf-8",
  "x-accel-buffering": "no",
};

const encoder = new TextEncoder();

/** An event as an SSE frame; a recorded one carries its id, which a reconnect resumes after. */
const frame = (event: ThreadEvent) =>
  `${"id" in event ? `id: ${event.id}\n` : ""}data: ${JSON.stringify(event)}\n\n`;

const recordedId = (event: AgentEvent) => ("id" in event ? event.id : null);

/** Where the history resumes: after `lastEventId`, or from the start when it isn't in it. */
const resumeIndex = (history: readonly AgentEvent[], lastEventId: string | null) =>
  lastEventId === null ? 0 : history.findIndex((event) => recordedId(event) === lastEventId) + 1;

export interface RelayOptions {
  /** The id of the last event the browser got (`Last-Event-ID`). */
  lastEventId?: string | null;
  /** When the relay closes on its own, in ms. */
  maxMs?: number;
  /** The request's: the browser left. */
  signal?: AbortSignal;
}

/**
 * The session's events as an SSE body. Resolves once the live stream is open, so a session the
 * platform can't stream fails here, before anything is sent.
 */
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
        const history: AgentEvent[] = [];
        for await (const event of platform.listEvents(sessionId)) {
          history.push(event);
        }
        const resumeAt = resumeIndex(history, lastEventId);
        for (const [index, event] of history.entries()) {
          const id = recordedId(event);
          if (index >= resumeAt) {
            relay(event);
          } else if (id !== null) {
            sent.add(id);
          }
        }
        send(`event: ${THREAD_EVENTS_READY}\ndata: {}\n\n`);
        for await (const event of live) {
          relay(event);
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

const STATUS_BY_CODE = new Map<string, number>(Object.entries(ERROR_STATUS_MAP));

const refusal = (status: number, code: string, message: string) =>
  Response.json({ code, defined: false, message }, { status });

/** A failure before the stream opened, as the response the browser gets instead. */
const refusalOf = (cause: unknown) => {
  if (cause instanceof ORPCError) {
    return refusal(STATUS_BY_CODE.get(cause.code) ?? 500, cause.code, cause.message);
  }
  if (cause instanceof AgentPlatformError) {
    return cause.failure === "notFound"
      ? refusal(404, "NOT_FOUND", "This conversation has ended. Start a new one.")
      : refusal(503, "SERVICE_UNAVAILABLE", "The copilot's platform didn't answer. Try again.");
  }
  throw cause;
};

/**
 * Serves the relay of thread `thread` in workspace `workspace` (a slug) to the person who started
 * it, signed in with their session cookie and still a member; anyone else is refused before the
 * thread is looked up.
 */
export const serveThreadEvents = async (
  request: Request,
  params: { thread: string; workspace: string },
  platform: AgentPlatform | null = deploymentAgentRuntime()?.platform ?? null,
): Promise<Response> => {
  try {
    const { principal } = await createORPCContext({ headers: request.headers });
    if (principal.kind !== "session") {
      return refusal(401, "UNAUTHORIZED", "Sign in to follow a copilot conversation.");
    }
    const workspace = await resolveWorkspace(principal, params.workspace);
    const ref = threadRefInput.safeParse(params);
    if (!ref.success) {
      return refusal(404, "NOT_FOUND", "No such conversation.");
    }
    const sessionId = platformSessionOf(await ownThread(workspace, ref.data.thread));
    if (platform === null) {
      throw new ORPCError("PRECONDITION_FAILED", { message: AGENT_UNAVAILABLE_MESSAGE });
    }
    const body = await openThreadRelay(platform, sessionId, {
      lastEventId: request.headers.get("last-event-id"),
      signal: request.signal,
    });
    return new Response(body, { headers: SSE_HEADERS });
  } catch (error) {
    return refusalOf(error);
  }
};
