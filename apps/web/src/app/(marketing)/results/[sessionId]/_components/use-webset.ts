"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@/trpc/react";

/**
 * Slow safety net only — live updates come from the eve event stream. This
 * covers a broken/unavailable stream and refreshes the server-computed
 * runAlive flag between events.
 */
const FALLBACK_POLL_MS = 15_000;

/** Collapse bursts of stream events into one refetch. */
const INVALIDATE_THROTTLE_MS = 400;

/** Delay before reconnecting a dropped stream while the run is active. */
const RECONNECT_DELAY_MS = 2_000;

/**
 * Source of truth for a webset build. Data always comes from tRPC
 * getSession; while a run is active the eve session's NDJSON event stream
 * (proxied by /api/sessions/:id/stream) acts as a doorbell that triggers
 * refetches, so progress lands in the UI as the agent writes it.
 */
export const useWebset = (sessionId: string) => {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const autoStartedRef = useRef(false);

  const sessionQuery = useQuery(
    trpc.search.getSession.queryOptions(
      { sessionId },
      {
        refetchInterval: (query) => {
          const status = query.state.data?.session.status;
          return status === "processing" || status === "pending" ? FALLBACK_POLL_MS : false;
        },
      },
    ),
  );

  const startRun = useMutation(
    trpc.search.startRun.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: trpc.search.getSession.queryKey({ sessionId }),
        }),
    }),
  );

  const session = sessionQuery.data?.session;

  useEffect(() => {
    if (!session || autoStartedRef.current || startRun.isPending) return;
    if (session.status !== "pending") return;
    autoStartedRef.current = true;
    startRun.mutate({ sessionId });
  }, [session, sessionId, startRun]);

  const status = session?.status;
  const eveSessionId = session?.eveSessionId;
  const streamActive = Boolean(eveSessionId) && (status === "processing" || status === "pending");

  useEffect(() => {
    if (!streamActive) return;

    const controller = new AbortController();
    let lastInvalidatedAt = 0;
    let trailingTimer: ReturnType<typeof setTimeout> | null = null;

    const invalidate = () => {
      lastInvalidatedAt = Date.now();
      void queryClient.invalidateQueries({
        queryKey: trpc.search.getSession.queryKey({ sessionId }),
      });
    };

    // Events arrive in bursts (message deltas, tool steps); refetch at most
    // every INVALIDATE_THROTTLE_MS with a trailing call so the last write
    // of a burst always lands.
    const onEvent = () => {
      const elapsed = Date.now() - lastInvalidatedAt;
      if (elapsed >= INVALIDATE_THROTTLE_MS) {
        invalidate();
        return;
      }
      trailingTimer ??= setTimeout(() => {
        trailingTimer = null;
        invalidate();
      }, INVALIDATE_THROTTLE_MS - elapsed);
    };

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });

    const consume = async () => {
      while (!controller.signal.aborted) {
        try {
          const response = await fetch(`/api/sessions/${sessionId}/stream`, {
            signal: controller.signal,
          });
          if (!response.ok || !response.body) throw new Error(`stream ${response.status}`);

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() ?? "";
            // Each NDJSON line is a session event — the doorbell. The
            // payload is irrelevant; the refetch carries the data.
            if (lines.some((line) => line.trim().length > 0)) onEvent();
          }
        } catch {
          // Aborted (cleanup) or transient failure — fall through.
        }

        if (controller.signal.aborted) return;
        // Stream ended: either the run finished (refetch flips status and
        // the effect cleans up) or the connection dropped (reconnect).
        invalidate();
        await sleep(RECONNECT_DELAY_MS);
      }
    };

    void consume();

    return () => {
      controller.abort();
      if (trailingTimer !== null) clearTimeout(trailingTimer);
    };
  }, [queryClient, sessionId, streamActive, trpc]);

  // Run liveness is computed server-side (shared lease in search-state.ts)
  // and refreshed by stream-driven refetches while the run is active.
  const isStale = session?.status === "processing" && !session.runAlive;

  const canResume = session?.status === "failed" || isStale;

  return {
    sessionQuery,
    session,
    isRunning: session?.status === "processing" && !isStale,
    canResume,
    resume: () => startRun.mutate({ sessionId }),
    isStartingRun: startRun.isPending,
    startRunError: startRun.error,
  };
};
