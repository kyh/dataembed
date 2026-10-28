"use client";

import { useEffect, useMemo, useRef } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { toast } from "@repo/ui/components/sonner";

import type { Run } from "@repo/contract/plugin/plugin-schema";
import { formatCount } from "@/lib/format";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

const ACTIVE_POLL_MS = 2000;
/** Runs started elsewhere (the copilot, an agent, a teammate) are noticed this often. */
const IDLE_POLL_MS = 15_000;

const isActive = (run: Run) => run.status === "queued" || run.status === "running";

const progressText = (run: Run) => {
  const { done, label, total } = run.progress;
  const count = total === null ? formatCount(done) : `${formatCount(done)}/${formatCount(total)}`;
  return label ? `${label} · ${count}` : count;
};

/** A signature that changes whenever any run moves, so records refetch as work lands. */
const progressSignature = (runs: Run[]) =>
  runs.map((run) => `${run.id}:${run.status}:${run.progress.done}`).join("|");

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

const RunRow = ({ run }: { run: Run }) => {
  const queryClient = useQueryClient();
  const cancel = useMutation(
    orpc.runs.cancel.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: () => queryClient.invalidateQueries({ queryKey: orpc.runs.list.key() }),
    }),
  );
  const percent =
    run.progress.total && run.progress.total > 0
      ? Math.min(100, Math.round((run.progress.done / run.progress.total) * 100))
      : null;
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{run.title}</span>
        <Button
          variant="ghost"
          size="xs"
          loading={cancel.isPending}
          onClick={() => cancel.mutate({ runId: run.id })}
        >
          Cancel
        </Button>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted">
        <div
          className={
            percent === null ? "h-full w-1/3 animate-pulse bg-primary/60" : "h-full bg-primary"
          }
          style={percent === null ? undefined : { width: `${percent}%` }}
        />
      </div>
      <span className="text-xs text-muted-foreground">
        {run.status === "queued" ? "Waiting to start" : progressText(run)}
      </span>
    </li>
  );
};

/**
 * Plugin runs working on this object (enrichments, find-records), polled every 2 s while any is
 * active; each step of progress refreshes the records so new values appear as they land.
 * Renders nothing when runs aren't available.
 */
export const ActiveRuns = ({ objectId }: { objectId: string }) => {
  const queryClient = useQueryClient();
  const runs = useQuery({
    ...orpc.runs.list.queryOptions({ input: { limit: 20, object: objectId } }),
    refetchInterval: (query) =>
      (query.state.data?.runs ?? []).some(isActive) ? ACTIVE_POLL_MS : IDLE_POLL_MS,
    retry: false,
  });
  const all = useMemo(() => runs.data?.runs ?? [], [runs.data]);
  const active = all.filter(isActive);
  const signature = progressSignature(all);
  const previous = useRef<string | null>(null);
  const watched = useRef(new Set<string>());

  useEffect(() => {
    if (previous.current !== null && previous.current !== signature) {
      void queryClient.invalidateQueries({ queryKey: orpc.records.list.key() });
      void queryClient.invalidateQueries({ queryKey: orpc.records.get.key() });
    }
    previous.current = signature;
    // Say how runs seen running here ended; runs that ended before the page opened stay quiet.
    for (const run of all) {
      if (isActive(run)) {
        watched.current.add(run.id);
      } else if (watched.current.delete(run.id)) {
        announceEnd(run);
      }
    }
  }, [all, queryClient, signature]);

  if (active.length === 0) {
    return null;
  }
  const [first] = active;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="gap-1.5 font-normal" />}
      >
        <LoaderCircleIcon className="animate-spin" />
        <span className="max-w-48 truncate">
          {active.length === 1 && first
            ? `${first.title} · ${progressText(first)}`
            : `${active.length} runs`}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-3">
        <p className="text-xs font-medium text-muted-foreground">Running now</p>
        <ul className="divide-y">
          {active.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
