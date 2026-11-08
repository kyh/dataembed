/**
 * Jobs: agent sessions that work unattended (an AI fill over a field, an import of records found
 * on the web, a plugin build), started by a plugin action or the app, followed by anyone in the
 * workspace, and stopped by whoever started them or an admin.
 */
import { z } from "zod";

import { objectRefSchema } from "../crm/ref-schema";

/** What a job does: every kind of agent session but a copilot thread. */
export const JOB_KINDS = ["fill", "import", "plugin_build"] as const;
export const jobKindSchema = z.enum(JOB_KINDS);
export type JobKind = z.infer<typeof jobKindSchema>;

/** The jobs a plugin action starts (`ctx.agent.startJob`). */
export const PLUGIN_JOB_KINDS = ["fill", "import"] as const;
export type PluginJobKind = (typeof PLUGIN_JOB_KINDS)[number];

/**
 * Where a job is: working, or how it ended: it finished its task, someone stopped it, it spent
 * its budget before it finished, or it failed (it couldn't go on, or the platform ended it).
 */
export const JOB_STATUSES = ["running", "done", "cancelled", "outOfBudget", "failed"] as const;
export const jobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof jobStatusSchema>;

const cents = z.number().int().nonnegative();

export const jobSchema = z.object({
  /** Its spend cap at list prices, in US cents. */
  budgetCents: cents,
  /** Whether the caller may stop it now: whoever started it, or an owner or admin, while it runs. */
  canCancel: z.boolean(),
  /** Someone stopped it: it can't change anything any more, and ends at its next step. */
  cancelRequested: z.boolean(),
  /** What it has spent so far at list prices, in US cents, as last reported. */
  costCents: cents,
  createdAt: z.string(),
  endedAt: z.string().nullable(),
  id: z.string(),
  kind: jobKindSchema,
  /** The object it works on; null for one about no object, or once the object is gone. */
  objectId: z.string().nullable(),
  progress: z.object({
    /** The records it has created or changed so far, by its entries in the activity log. */
    done: z.number().int().nonnegative(),
    /** How many it set out to work through; null when it couldn't know. */
    total: z.number().int().nonnegative().nullable(),
  }),
  /** The person it runs for; null once they're gone. */
  startedBy: z.string().nullable(),
  status: jobStatusSchema,
  title: z.string(),
});
export type Job = z.infer<typeof jobSchema>;

/** The longest a `jobs.get` waits for a job to end. */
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
