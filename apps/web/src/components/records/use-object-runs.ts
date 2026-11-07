"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { Run } from "@repo/contract/plugin/plugin-schema";
import { orpc } from "@/orpc/client";
import { refreshRecordReads } from "@/orpc/mutation-effects";

import { createRunWatcher, isActive } from "./run-watcher";

const ACTIVE_POLL_MS = 2000;
/** Runs started elsewhere (the copilot, an agent, a teammate) are noticed this often. */
const IDLE_POLL_MS = 15_000;

const announceEnd = (run: Run) => {
  if (run.status === "failed") {
    // A failure stays until it is dismissed: it is easy to miss, and nothing else records it.
    toast.error(`${run.title} failed`, {
      closeButton: true,
      description: run.error ?? undefined,
      duration: Number.POSITIVE_INFINITY,
    });
  } else if (run.status === "cancelled") {
    toast.info(`${run.title} was cancelled`);
  } else {
    toast.success(`${run.title} finished`);
  }
};

/**
 * Plugin runs working on this object (enrichments, find-records), polled every 2 s while any is
 * active. Every page of an object or a record watches them through its runner, so the values a run
 * fills in appear wherever they show. Empty when runs aren't available.
 */
export const useObjectRuns = (objectId: string) => {
  const queryClient = useQueryClient();
  const query = useQuery({
    ...orpc.runs.list.queryOptions({ input: { limit: 20, object: objectId } }),
    refetchInterval: ({ state }) =>
      (state.data?.runs ?? []).some(isActive) ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    retry: false,
  });
  const runs = useMemo(() => query.data?.runs ?? [], [query.data]);
  // oxlint-disable-next-line react/hook-use-state -- made once for the page's life: nothing sets it
  const [watch] = useState(() =>
    createRunWatcher({
      announce: announceEnd,
      refresh: () => {
        void refreshRecordReads(queryClient);
      },
    }),
  );
  useEffect(() => {
    watch(runs);
  }, [runs, watch]);
  return runs;
};
