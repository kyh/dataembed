"use client";

import { useEffect, useRef } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import type { Job } from "@repo/contract/job/job-schema";
import { formatCount } from "@repo/contract/text";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { invalidateReads } from "@/orpc/query-client";

/** How often the jobs are read again while one runs. */
const POLL_MS = 5000;

const isRunning = (job: Job) => job.status === "running";

const progressText = ({ progress }: Job) =>
  progress.total === null
    ? formatCount(progress.done)
    : `${formatCount(progress.done)}/${formatCount(progress.total)}`;

const JobRow = ({ job }: { job: Job }) => {
  const workspace = useWorkspaceSlug();
  const cancel = useMutation(orpc.jobs.cancel.mutationOptions());
  const { done, total } = job.progress;
  const percent =
    total !== null && total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{job.title}</span>
        {job.canCancel ? (
          <Button
            variant="ghost"
            size="xs"
            loading={cancel.isPending}
            onClick={() => cancel.mutate({ job: job.id, workspace })}
          >
            Cancel
          </Button>
        ) : null}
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
        {job.cancelRequested ? "Stopping" : progressText(job)}
      </span>
    </li>
  );
};

/**
 * The jobs at work on an object, for its records page: a count that opens to each one's progress
 * and its Cancel, read again every few seconds while one runs. Nothing on the page writes what a
 * job changes, so as one moves on or ends, the records are read again here.
 */
export const ActiveJobs = ({ object }: { object: string }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    ...orpc.jobs.list.queryOptions({ input: { object, workspace } }),
    refetchInterval: (query) => (query.state.data?.jobs.some(isRunning) ? POLL_MS : false),
  });
  const jobs = data?.jobs ?? [];
  const running = jobs.filter(isRunning);
  const moved = running.map((job) => `${job.id}:${job.progress.done}`).join(",");
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (seen.current !== null && seen.current !== moved) {
      void invalidateReads(queryClient, ["records"]);
    }
    seen.current = moved;
  }, [moved, queryClient, seen]);

  const [first] = running;
  if (!first) {
    return null;
  }
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="gap-1.5 font-normal" />}
      >
        <LoaderCircleIcon className="animate-spin" />
        <span className="max-w-48 truncate">
          {running.length === 1
            ? `${first.title} · ${progressText(first)}`
            : `${running.length} jobs`}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-3">
        <p className="text-xs font-medium text-muted-foreground">Running now</p>
        <ul className="divide-y">
          {running.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
