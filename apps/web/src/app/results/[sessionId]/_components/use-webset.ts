"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

import type { QueryClient } from "@tanstack/react-query";
import { orpc } from "@/orpc/react";

/**
 * Refetch the webset this hook owns. Partial-match key, so it keeps matching
 * if the query's input ever grows a field. Exported for the sibling
 * components that write to the same session.
 */
export const invalidateWebset = (queryClient: QueryClient, sessionId: string) =>
  queryClient.invalidateQueries({
    queryKey: orpc.search.getSession.key({ input: { sessionId } }),
  });

/**
 * Slow safety net only — live updates come from the eve event stream. This
 * covers a broken/unavailable stream and refreshes the server-computed
 * runAlive flag between events.
 */
const FALLBACK_POLL_MS = 15_000;

/**
 * Tool execution is opaque to the event stream (events fire at tool
 * boundaries), but the tools write rows continuously — per-query inserts,
 * per-result verifications. While a tool is running, poll at this rate so
 * that mid-tool progress lands; the stream still delivers boundaries and
 * narration instantly.
 */
const TOOL_RUNNING_POLL_MS = 2000;

/** Collapse bursts of data-bearing stream events into one refetch. */
const INVALIDATE_THROTTLE_MS = 400;

/** Delay before reconnecting a dropped stream while the run is active. */
const RECONNECT_DELAY_MS = 2000;

const waitForReconnect = (signal: AbortSignal) => {
  if (signal.aborted) {
    return Promise.resolve();
  }
  const waitSignal = AbortSignal.any([signal, AbortSignal.timeout(RECONNECT_DELAY_MS)]);
  // oxlint-disable-next-line promise/avoid-new -- adapts an event listener; there is no promise-returning equivalent in the browser
  return new Promise<void>((resolve) => {
    waitSignal.addEventListener("abort", () => resolve(), { once: true });
  });
};

/** Live agent narration derived from the eve session event stream. */
export interface AgentActivity {
  /** Cumulative assistant text of the current message block (token stream). */
  message: string;
  /** Tools the agent is currently executing. */
  tools: string[];
}

const IDLE_ACTIVITY: AgentActivity = { message: "", tools: [] };

// Minimal shapes of the eve stream events we render — everything else is
// treated as an opaque doorbell. See eve docs: concepts/sessions-runs-and-streaming.
const streamEventSchema = z.discriminatedUnion("type", [
  z.object({
    data: z.object({ messageSoFar: z.string() }),
    type: z.literal("message.appended"),
  }),
  z.object({
    data: z.object({
      actions: z.array(z.object({ kind: z.string(), toolName: z.string().optional() }).loose()),
    }),
    type: z.literal("actions.requested"),
  }),
  z.object({ type: z.literal("action.result") }).loose(),
  z.object({ type: z.literal("turn.completed") }).loose(),
]);

/**
 * Which events indicate the agent wrote something to the DB (worth a
 * refetch) versus pure narration (message/reasoning deltas).
 */
const DATA_EVENT_TYPES = new Set([
  "action.result",
  "turn.completed",
  "turn.failed",
  "session.waiting",
  "session.completed",
  "session.failed",
]);

/**
 * Source of truth for a webset build. Data always comes from oRPC
 * getSession; while a run is active the eve session's NDJSON event stream
 * (proxied by /api/sessions/:id/stream) streams agent narration
 * (token-level text + running tools) and triggers refetches whenever the
 * agent finishes a step that wrote to the DB.
 */
export const useWebset = (sessionId: string) => {
  const queryClient = useQueryClient();
  const autoStartedRef = useRef(false);
  const [activity, setActivity] = useState<AgentActivity>(IDLE_ACTIVITY);

  const toolRunning = activity.tools.length > 0;

  const sessionQuery = useQuery(
    orpc.search.getSession.queryOptions({
      input: { sessionId },
      refetchInterval: (query) => {
        const status = query.state.data?.session.status;
        if (status !== "processing" && status !== "pending") {
          return false;
        }
        return toolRunning ? TOOL_RUNNING_POLL_MS : FALLBACK_POLL_MS;
      },
    }),
  );

  const startRun = useMutation(
    orpc.search.startRun.mutationOptions({
      onSuccess: () => invalidateWebset(queryClient, sessionId),
    }),
  );

  const cancelRun = useMutation(
    orpc.search.cancelRun.mutationOptions({
      onSuccess: () => invalidateWebset(queryClient, sessionId),
    }),
  );

  const session = sessionQuery.data?.session;

  useEffect(() => {
    if (!session || autoStartedRef.current || startRun.isPending) {
      return;
    }
    if (session.status !== "pending") {
      return;
    }
    autoStartedRef.current = true;
    startRun.mutate({ sessionId });
  }, [session, sessionId, startRun]);

  const status = session?.status;
  const eveSessionId = session?.eveSessionId;
  const streamActive = Boolean(eveSessionId) && (status === "processing" || status === "pending");

  useEffect(() => {
    if (!streamActive) {
      return;
    }

    const controller = new AbortController();
    let lastInvalidatedAt = 0;
    let trailingTimer: ReturnType<typeof setTimeout> | null = null;
    // Reconnect cursor: events consumed so far. Prevents replaying (and
    // re-rendering) history after a dropped connection.
    let eventCount = 0;

    const invalidate = () => {
      lastInvalidatedAt = Date.now();
      void invalidateWebset(queryClient, sessionId);
    };

    // Data-bearing events arrive in bursts; refetch at most every
    // INVALIDATE_THROTTLE_MS with a trailing call so the last write of a
    // burst always lands.
    const requestInvalidate = () => {
      const elapsed = Date.now() - lastInvalidatedAt;
      if (elapsed >= INVALIDATE_THROTTLE_MS) {
        invalidate();
        return;
      }
      if (trailingTimer === null) {
        trailingTimer = setTimeout(() => {
          trailingTimer = null;
          invalidate();
        }, INVALIDATE_THROTTLE_MS - elapsed);
      }
    };

    const onLine = (line: string) => {
      eventCount += 1;

      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        return;
      }

      const typed = z.object({ type: z.string() }).loose().safeParse(raw);
      if (!typed.success) {
        return;
      }
      if (DATA_EVENT_TYPES.has(typed.data.type)) {
        requestInvalidate();
      }

      const parsed = streamEventSchema.safeParse(raw);
      if (!parsed.success) {
        return;
      }
      const event = parsed.data;

      switch (event.type) {
        case "message.appended": {
          const message = event.data.messageSoFar;
          setActivity((prev) => ({ ...prev, message }));
          break;
        }
        case "actions.requested": {
          const tools = event.data.actions.flatMap((action) =>
            action.kind === "tool-call" && action.toolName !== undefined ? [action.toolName] : [],
          );
          if (tools.length > 0) {
            setActivity((prev) => ({ ...prev, tools }));
          }
          break;
        }
        case "action.result":
        case "turn.completed": {
          setActivity((prev) => (prev.tools.length > 0 ? { ...prev, tools: [] } : prev));
          break;
        }
        default: {
          break;
        }
      }
    };

    const consume = async () => {
      while (!controller.signal.aborted) {
        try {
          const response = await fetch(
            `/api/sessions/${sessionId}/stream?startIndex=${eventCount}`,
            { signal: controller.signal },
          );
          if (response.ok && response.body) {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = "";

            for (;;) {
              const { done, value } = await reader.read();
              if (done) {
                break;
              }
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";
              for (const line of lines) {
                if (line.trim().length > 0) {
                  onLine(line);
                }
              }
            }
          }
        } catch {
          // Aborted (cleanup) or transient failure — fall through.
        }

        if (controller.signal.aborted) {
          return;
        }
        // Stream ended: either the run finished (refetch flips status and
        // the effect cleans up) or the connection dropped (reconnect).
        invalidate();
        await waitForReconnect(controller.signal);
      }
    };

    void consume();

    return () => {
      controller.abort();
      if (trailingTimer !== null) {
        clearTimeout(trailingTimer);
      }
    };
    // The agent's final message intentionally survives stream close — it is
    // the run summary shown above the table until the page unmounts.
  }, [queryClient, sessionId, streamActive]);

  // Run liveness is computed server-side (shared lease in search-state.ts)
  // and refreshed by stream-driven refetches while the run is active.
  const isStale = session?.status === "processing" && !session.runAlive;

  const canResume = session?.status === "failed" || isStale;

  return {
    activity,
    canResume,
    isRunning: session?.status === "processing" && !isStale,
    isStartingRun: startRun.isPending,
    isStopping: cancelRun.isPending,
    resume: () => startRun.mutate({ sessionId }),
    session,
    sessionQuery,
    startRunError: startRun.error,
    stop: () => cancelRun.mutate({ sessionId }),
  };
};
