import type { Job } from "@repo/contract/job/job-schema";
import { cn } from "cn";

import { TimeAgo } from "#/components/app/time-ago.tsx";

const RUN_STATUS_LABELS = {
  cancelled: "Cancelled",
  done: "Done",
  failed: "Failed",
  outOfBudget: "Out of budget",
  running: "Running",
  stopping: "Stopping",
} as const satisfies Record<Job["status"], string>;

/** How a run went, and when it ended, or started while it works. */
export const AutomationRunOutcome = ({ run }: { run: Job }) => {
  const failed = run.status === "failed" || run.status === "outOfBudget";

  return (
    <div className="flex flex-col">
      <span className={cn(failed && "text-destructive")}>{RUN_STATUS_LABELS[run.status]}</span>
      <span className="text-xs whitespace-nowrap text-muted-foreground">
        <TimeAgo value={"endedAt" in run ? run.endedAt : run.createdAt} />
      </span>
    </div>
  );
};
