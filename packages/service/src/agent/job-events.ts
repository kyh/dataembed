import { z } from "zod";

/** The route a job's end reaches the agent on, to reach the sessions watching it. */
export const JOB_ENDED_ROUTE = "/eve/v1/jobs/ended";

/** The event a session subscribes to with `eve__subscribe` to hear that a job ended. */
export const JOB_ENDED_EVENT = "job.ended";

export const jobEndedInput = z.strictObject({
  jobId: z.uuid().describe("The job's id, as the jobs tools return it."),
});

const NOTICE_TAG = "job-ended";

/** What a subscribed session receives when the job ends: the job, as `jobs_get` presents it. */
export const jobEndedNotice = (jobId: string, presented: string) =>
  [
    `<${NOTICE_TAG} id="${jobId}">`,
    presented,
    `</${NOTICE_TAG}>`,
    "A job you subscribed to ended. Tell the person in a sentence or two what it did and what it couldn't.",
  ].join("\n");

/** True for a message that is a job's notice, which the thread keeps from the person's own. */
export const isJobEndedNotice = (text: string) => text.startsWith(`<${NOTICE_TAG} id="`);
