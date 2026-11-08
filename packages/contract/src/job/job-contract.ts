import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { workspaceBase } from "../base";
import { getJobInput, jobRefInput, jobSchema, listJobsInput } from "./job-schema";

const jobOutput = z.object({ job: jobSchema });

/**
 * Background jobs (`./job-schema`): agent sessions that fill, import or build a plugin, each
 * started by a plugin action (`plugins.runAction` answers with the job) or the app.
 */
export const jobContract = {
  cancel: workspaceBase
    .meta(
      openapi({
        description:
          "Stops a running job: from now on it can't change anything, and it ends at its next step. What it changed so far stays (undo it from the activity log). Whoever started it, or an owner or admin.",
        summary: "Cancel a job",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["jobs"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(jobRefInput)
    .output(jobOutput),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One job: what it does, whether it is running, done, cancelled, out of budget or failed, its progress (records changed of those it set out to) and its spend. With waitSeconds it answers once the job ends, or when the wait is up.",
        summary: "Get a job",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(getJobInput)
    .output(jobOutput),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's jobs, newest first (the last 50): AI fills, imports from the web and plugin builds, running or ended, with their progress. Pass object for the jobs working on one object.",
        summary: "List jobs",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .input(listJobsInput)
    .output(z.object({ jobs: z.array(jobSchema) })),
};
