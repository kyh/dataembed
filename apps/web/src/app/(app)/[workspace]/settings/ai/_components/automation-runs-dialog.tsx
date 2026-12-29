"use client";

import type { Automation } from "@repo/contract/automation/automation-schema";
import type { Job } from "@repo/contract/job/job-schema";
import { isJobActive } from "@repo/contract/job/job-schema";
import { pluralize } from "@repo/contract/text";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { formatCents } from "#/lib/format.ts";
import { orpc } from "#/orpc/client.ts";

import { AutomationRunOutcome } from "./automation-run-outcome.tsx";

const POLL_MS = 5000;

const RunRow = ({ run }: { run: Job }) => {
  const workspace = useWorkspaceSlug();
  const cancel = useMutation(orpc.jobs.cancel.mutationOptions());

  return (
    <li className="flex items-center gap-3 py-2.5 last:pb-0">
      <AutomationRunOutcome run={run} />
      {run.status === "running" && run.canCancel ? (
        <Button
          type="button"
          variant="secondary"
          size="xs"
          loading={cancel.isPending}
          onClick={() => {
            cancel.mutate({ jobId: run.id, workspace });
          }}
        >
          Cancel run
        </Button>
      ) : null}
      <div className="ml-auto flex flex-col text-right text-muted-foreground tabular-nums">
        <span>{pluralize(run.progress.done, "record")} changed</span>
        <span className="text-xs">
          {formatCents(run.costCents)} of {formatCents(run.budgetCents)}
        </span>
      </div>
    </li>
  );
};

const Runs = ({ automationId }: { automationId: string }) => {
  const workspace = useWorkspaceSlug();

  const read = readStateOf(
    useQuery({
      ...orpc.automations.get.queryOptions({ input: { automationId, workspace } }),
      refetchInterval: (query) =>
        query.state.data?.runs.some(isJobActive) === true ? POLL_MS : false,
    }),
  );

  if (read.kind !== "ready") {
    return <ReadFallback read={read} />;
  }

  return (
    <ul className="divide-y">
      {read.data.runs.map((run) => (
        <RunRow key={run.id} run={run} />
      ))}
    </ul>
  );
};

/** An automation's latest runs: how each went, what it changed and spent, and its Cancel. */
export const AutomationRunsDialog = ({ automation }: { automation: Automation }) => (
  <Dialog>
    <DialogTrigger
      render={
        <Button type="button" variant="link" size="xs" className="h-auto border-0 p-0 underline" />
      }
    >
      See runs<span className="sr-only"> of {automation.name}</span>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Runs of “{automation.name}”</DialogTitle>
        <DialogDescription>
          The latest runs, newest first, with what each spent of its budget.
        </DialogDescription>
      </DialogHeader>
      <Runs automationId={automation.id} />
    </DialogContent>
  </Dialog>
);
