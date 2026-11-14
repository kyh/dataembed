"use client";

import { useEffect, useRef, useState } from "react";
import { BanIcon, CheckIcon, CircleAlertIcon, LoaderCircleIcon } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Progress } from "@repo/ui/components/progress";

import type { Job } from "@repo/contract/job/job-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isJobActive } from "@repo/contract/job/job-schema";
import { formatCount } from "@repo/contract/text";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";
import { invalidateReads } from "@/orpc/query-client";

/** How often the jobs are read again while one is at work. */
const POLL_MS = 5000;

const progressText = ({ progress }: Job) =>
  progress.total === null
    ? formatCount(progress.done)
    : `${formatCount(progress.done)}/${formatCount(progress.total)}`;

const statusText = (job: Job) => {
  switch (job.status) {
    case "running": {
      return progressText(job);
    }
    case "stopping": {
      return "Stopping";
    }
    case "done": {
      return "Done";
    }
    case "cancelled": {
      return "Cancelled";
    }
    case "outOfBudget": {
      return "Out of budget";
    }
    case "failed": {
      return "Failed";
    }
    default: {
      throw job satisfies never;
    }
  }
};

const OutcomeIcon = ({ jobs }: { jobs: readonly Job[] }) => {
  if (jobs.some((job) => job.status === "failed" || job.status === "outOfBudget")) {
    return <CircleAlertIcon className="text-destructive" />;
  }
  if (jobs.every((job) => job.status === "cancelled")) {
    return <BanIcon className="text-muted-foreground" />;
  }
  return <CheckIcon />;
};

/** Indeterminate until the job knows its total. */
const ProgressBar = ({ job: { progress, title } }: { job: Job }) => (
  <Progress
    aria-label={title}
    max={progress.total ?? undefined}
    value={progress.total !== null && progress.total > 0 ? progress.done : null}
  />
);

const JobRow = ({ job, onDismiss }: { job: Job; onDismiss: () => void }) => {
  const workspace = useWorkspaceSlug();
  const cancel = useMutation(orpc.jobs.cancel.mutationOptions());
  return (
    <li className="flex flex-col gap-1.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-medium">{job.title}</span>
        {job.status === "running" && job.canCancel ? (
          <Button
            variant="ghost"
            size="xs"
            loading={cancel.isPending}
            onClick={() => cancel.mutate({ job: job.id, workspace })}
          >
            Cancel
          </Button>
        ) : null}
        {isJobActive(job) ? null : (
          <Button variant="ghost" size="xs" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      {isJobActive(job) ? <ProgressBar job={job} /> : null}
      <span className="text-xs text-muted-foreground">{statusText(job)}</span>
    </li>
  );
};

const addAll = (set: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> =>
  new Set([...set, ...ids]);

/** A running job's done count, by its id. */
const runningProgress = (jobs: readonly Job[]): ReadonlyMap<string, number> =>
  new Map(jobs.flatMap((job) => (job.status === "running" ? [[job.id, job.progress.done]] : [])));

/**
 * The jobs at work on an object, for its records page: a count that opens to each one's progress
 * and its Cancel, read again every few seconds while one is at work. A job seen at work here stays
 * once it ends, with how it ended, until it is dismissed. Nothing on the page writes what a job
 * changes, so its records are read again here: the object's as a running job moves on, and every
 * object's once it stops running, since its agent may have written others too.
 */
export const ActiveJobs = ({ object }: { object: CrmObject }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    ...orpc.jobs.list.queryOptions({ input: { object: object.id, workspace } }),
    refetchInterval: (query) => (query.state.data?.jobs.some(isJobActive) ? POLL_MS : false),
  });
  const jobs = data?.jobs ?? [];
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const newlyActive = jobs.filter((job) => isJobActive(job) && !seen.has(job.id));
  if (newlyActive.length > 0) {
    setSeen(
      addAll(
        seen,
        newlyActive.map((job) => job.id),
      ),
    );
  }
  const watched = jobs.filter((job) => isJobActive(job) || seen.has(job.id));
  const shown = watched.filter((job) => !dismissed.has(job.id));
  const lastRunning = useRef<ReadonlyMap<string, number>>(new Map());
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the query cache's records: a job writes them on the server, where no client mutation's `invalidates` applies, so a poll of the jobs that shows one moved on or stopped reads them again
  useEffect(() => {
    const before = lastRunning.current;
    const running = runningProgress(data?.jobs ?? []);
    lastRunning.current = running;
    if ([...before.keys()].some((id) => !running.has(id))) {
      void invalidateReads(queryClient, ["records"]);
    } else if ([...running].some(([id, done]) => before.has(id) && before.get(id) !== done)) {
      // Charts read an object's aggregates by its slug, the grid and records by its id.
      for (const key of [object.id, object.slug]) {
        void queryClient.invalidateQueries({
          queryKey: orpc.records.key({ input: { object: key } }),
        });
      }
    }
  }, [data, lastRunning, object.id, object.slug, queryClient]);

  const [first] = shown;
  if (!first) {
    return null;
  }
  const atWork = shown.some(isJobActive);
  const summary =
    shown.length === 1
      ? `${first.title} · ${statusText(first)}`
      : `${formatCount(shown.length)} jobs${atWork ? "" : " ended"}`;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="gap-1.5 font-normal" />}
      >
        {atWork ? <LoaderCircleIcon className="animate-spin" /> : <OutcomeIcon jobs={shown} />}
        <span className="max-w-48 truncate">{summary}</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-3">
        <p className="text-xs font-medium text-muted-foreground">Jobs</p>
        <ul className="divide-y">
          {shown.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              onDismiss={() => setDismissed((current) => addAll(current, [job.id]))}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
};
