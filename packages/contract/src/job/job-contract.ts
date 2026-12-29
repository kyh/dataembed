import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import { getJobInput, jobRefInput, jobSchema, listJobsInput } from "./job-schema.ts";

const jobOutput = z.object({ job: jobSchema });

export const jobContract = {
  cancel: workspaceProcedure({
    summary: "Cancel a job",
    description:
      "Stops a running job: it can't change anything from now on, and is stopping until its next step. What it changed stays (undo it from the activity log). Stopping or ended, it is answered as is. Whoever started it, or an owner or admin with the admin scope.",
    access: agentWrite("write", ["jobs", "automations"], { idempotent: true }),
  })
    .input(jobRefInput)
    .output(jobOutput),

  get: workspaceProcedure({
    summary: "Get a job",
    description:
      "One job: what it does, whether it is running, stopping, done, cancelled, out of budget or failed, its progress (records changed of those it set out to) and its spend. With waitSeconds it answers once the job ends, or when the wait is up.",
    access: AGENT_READ,
  })
    .input(getJobInput)
    .output(jobOutput),

  list: workspaceProcedure({
    summary: "List jobs",
    description:
      "The workspace's jobs, newest first (the last 50): AI fills and imports from the web, with status and progress. Pass object for one object's jobs.",
    access: AGENT_READ,
  })
    .input(listJobsInput)
    .output(z.object({ jobs: z.array(jobSchema) })),
};
