import { call } from "@orpc/server";
import { toolNameOf } from "@repo/contract/agent-catalog";
import type { Job, JobStatus } from "@repo/contract/job/job-schema";
import {
  getJobInput,
  isJobActive,
  JOB_WAIT_MAX_SECONDS,
  jobRefInput,
  listJobsInput,
} from "@repo/contract/job/job-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router.ts";
import type { Presenters } from "./presenter.ts";
import { presenter, toJson } from "./presenter.ts";

const WAIT_HINT = `It works on after this call: ${toolNameOf(["jobs", "get"])} with its id and waitSeconds (up to ${JOB_WAIT_MAX_SECONDS}) answers once it ends; ${toolNameOf(["jobs", "cancel"])} stops it.`;

const NOTES: Record<JobStatus, string | null> = {
  cancelled: "It was cancelled; what it changed before stays.",
  done: null,
  failed: "It stopped on an error; what it changed before stays.",
  outOfBudget: "It spent its budget before it finished; what it changed stays.",
  running: WAIT_HINT,
  stopping: "It is stopping: it can't change anything any more, and ends at its next step.",
};

export const presentJob = (job: Job) => {
  const note = NOTES[job.status];
  const json = toJson(job);
  const presented: JsonObject = note === null ? { job: json } : { job: json, note };

  return presented;
};

export const jobPresenters = {
  "jobs.cancel": presenter(jobRefInput, async (input, { context }) => {
    const { job } = await call(appRouter.jobs.cancel, input, { context });

    return presentJob(job);
  }),
  "jobs.get": presenter(getJobInput, async (input, { context }) => {
    const { job } = await call(appRouter.jobs.get, input, { context });

    return presentJob(job);
  }),
  "jobs.list": presenter(listJobsInput, async (input, { context }) => {
    const { jobs } = await call(appRouter.jobs.list, input, { context });
    const presented: JsonObject = { jobs: toJson(jobs) };

    if (jobs.some(isJobActive)) {
      presented.note = WAIT_HINT;
    }

    return presented;
  }),
} satisfies Presenters;
