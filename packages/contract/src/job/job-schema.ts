import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";

export const JOB_KINDS = ["fill", "import"] as const;
export const jobKindSchema = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof jobKindSchema>;

export const ENDED_JOB_STATUSES = ["done", "cancelled", "outOfBudget", "failed"] as const;
export type EndedJobStatus = (typeof ENDED_JOB_STATUSES)[number];

const cents = z.number().int().nonnegative();

const jobFields = {
  /** At list prices. */
  budgetCents: cents,
  /** At list prices, as last reported. */
  costCents: cents,
  createdAt: z.string(),
  id: z.string(),
  kind: jobKindSchema,
  objectId: z.string().nullable(),
  progress: z.object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().nullable(),
  }),
  startedBy: z.string().nullable(),
  title: z.string(),
};

export const jobSchema = z.discriminatedUnion("status", [
  z.object({ ...jobFields, canCancel: z.boolean(), status: z.literal("running") }),
  /** Cancelled: it can't change anything any more, and ends at its next step. */
  z.object({ ...jobFields, status: z.literal("stopping") }),
  z.object({ ...jobFields, endedAt: z.string(), status: z.enum(ENDED_JOB_STATUSES) }),
]);
export type Job = z.infer<typeof jobSchema>;
export type JobStatus = Job["status"];
export type ActiveJob = Extract<Job, { status: "running" | "stopping" }>;

export const isJobActive = (job: Job): job is ActiveJob =>
  job.status === "running" || job.status === "stopping";

export const JOB_WAIT_MAX_SECONDS = 30;

export const jobRefInput = z.object({ job: z.uuid().describe("The job's id") });

export const getJobInput = jobRefInput.extend({
  waitSeconds: z
    .number()
    .int()
    .min(0)
    .max(JOB_WAIT_MAX_SECONDS)
    .default(0)
    .describe(
      `Wait up to this many seconds (at most ${JOB_WAIT_MAX_SECONDS}) for the job to end before answering; 0 answers at once`,
    ),
});

export const listJobsInput = z.object({
  object: objectRefSchema.optional().describe("Only the jobs working on this object"),
});
