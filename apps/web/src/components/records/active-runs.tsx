"use client";

import { LoaderCircleIcon } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import type { Run } from "@repo/contract/plugin/plugin-schema";
import { formatCount } from "@repo/contract/text";
import { orpc } from "@/orpc/client";

import { isActive } from "./run-watcher";

const progressText = (run: Run) => {
  const { done, label, total } = run.progress;
  const count = total === null ? formatCount(done) : `${formatCount(done)}/${formatCount(total)}`;
  return label ? `${label} · ${count}` : count;
};

const RunRow = ({ run }: { run: Run }) => {
  const cancel = useMutation(orpc.runs.cancel.mutationOptions());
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

/** The runs in progress among `runs`: a count that opens to each one's progress and its Cancel. */
export const ActiveRuns = ({ runs }: { runs: readonly Run[] }) => {
  const active = runs.filter(isActive);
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
