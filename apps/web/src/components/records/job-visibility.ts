import type { Job } from "@repo/contract/job/job-schema";
import { isJobActive } from "@repo/contract/job/job-schema";

export const ENDED_JOB_SHOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a job shows on its object's toolbar: at work while it runs, then how it ended, to every
 * member, for a day after it ends unless this viewer dismissed it.
 */
export const jobVisibilityOf = (job: Job, dismissed: ReadonlySet<string>, now: number) => {
  if (isJobActive(job)) {
    return "atWork";
  }

  if (dismissed.has(job.id) || now - Date.parse(job.endedAt) >= ENDED_JOB_SHOWN_MS) {
    return "hidden";
  }

  return "ended";
};
