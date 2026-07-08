"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@/trpc/react";

const POLL_INTERVAL_MS = 1500;
const RUN_STALE_MS = 90_000;

/**
 * Source of truth for a webset build: polls tRPC getSession while the run
 * is active (the eve agent writes progress to the DB), auto-starts a run
 * for fresh sessions, and exposes a resume for stalled/failed runs.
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
          return status === "processing" || status === "pending" ? POLL_INTERVAL_MS : false;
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

  const lastRunAt = session?.lastRunAt ? new Date(session.lastRunAt).getTime() : null;
  const isStale =
    session?.status === "processing" &&
    (lastRunAt === null || Date.now() - lastRunAt > RUN_STALE_MS);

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
