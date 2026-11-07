"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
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
 * The runs each tab has announced the end of. Each page watches for itself, and one hidden in an
 * `Activity` still holds the runs it watched, so showing it again would repeat another page.
 */
const announcedRuns = new WeakMap<QueryClient, Set<string>>();

const announceOnce = (queryClient: QueryClient, run: Run) => {
  const announced = announcedRuns.get(queryClient) ?? new Set<string>();
  announcedRuns.set(queryClient, announced);
  if (!announced.has(run.id)) {
    announced.add(run.id);
    announceEnd(run);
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
      announce: (run) => announceOnce(queryClient, run),
      refresh: () => {
        void refreshRecordReads(queryClient);
      },
    }),
  );
  // No answer yet isn't an empty list: looking at one would make the first answer read as a change.
  useEffect(() => {
    if (query.data !== undefined) {
      watch(query.data.runs);
    }
  }, [query.data, watch]);
  return runs;
};
