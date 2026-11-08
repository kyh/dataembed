/** The jobs tools' presenters: each job with what an agent does next about it. */
import { toolNameOf } from "@repo/contract/agent-catalog";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Job } from "@repo/contract/job/job-schema";
import {
  getJobInput,
  JOB_WAIT_MAX_SECONDS,
  jobRefInput,
  listJobsInput,
} from "@repo/contract/job/job-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { presenter, toJson } from "./presenter";

const WAIT_HINT = `It works on after this call: ${toolNameOf(["jobs", "get"])} with its id and waitSeconds (up to ${JOB_WAIT_MAX_SECONDS}) answers once it ends; ${toolNameOf(["jobs", "cancel"])} stops it.`;

const NOTES: Record<Job["status"], string | null> = {
  cancelled: "It was cancelled; what it changed before stays.",
  done: null,
  failed: "It stopped on an error; what it changed before stays.",
  outOfBudget: "It spent its budget before it finished; what it changed stays.",
  running: WAIT_HINT,
};

/** A job for a model: its DTO, with a note on what it means or how to follow it. */
export const presentJob = (job: Job): JsonObject => {
  const note =
    job.cancelRequested && job.status === "running" ? "It is stopping." : NOTES[job.status];
  const json = toJson(job);
  return note === null ? { job: json } : { job: json, note };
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
    if (jobs.some((job) => job.status === "running")) {
      presented.note = WAIT_HINT;
    }
    return presented;
  }),
} satisfies Presenters;
