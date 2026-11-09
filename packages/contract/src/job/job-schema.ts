import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";

export const JOB_KINDS = ["fill", "import", "plugin_build"] as const;
export const jobKindSchema = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof jobKindSchema>;

export const PLUGIN_JOB_KINDS = ["fill", "import"] as const;
export type PluginJobKind = (typeof PLUGIN_JOB_KINDS)[number];

export const JOB_STATUSES = ["running", "done", "cancelled", "outOfBudget", "failed"] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

const cents = z.number().int().nonnegative();

export const jobSchema = z.object({
  /** At list prices. */
  budgetCents: cents,
  canCancel: z.boolean(),
  /** It can't change anything any more, and ends at its next step. */
  cancelRequested: z.boolean(),
  /** At list prices, as last reported. */
  costCents: cents,
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  id: z.string(),
  kind: jobKindSchema,
  objectId: z.string().nullable(),
  progress: z.object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative().nullable(),
  }),
  startedBy: z.string().nullable(),
  status: jobStatusSchema,
  title: z.string(),
});
export type Job = z.infer<typeof jobSchema>;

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
