import { z } from "zod";

import { scopeSchema } from "../access.ts";
import { fieldRefSchema } from "../field/field-ref.ts";
import { jobSchema } from "../job/job-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { profileRefSchema } from "../plugin/type-id.ts";

export const RECORD_CHANGES = ["created", "updated", "deleted"] as const;

const recordChangeSchema = z.enum(RECORD_CHANGES);

export type RecordChangeKind = z.infer<typeof recordChangeSchema>;

export const AUTOMATION_PERIODS = ["hour", "day", "week"] as const;

const automationPeriodSchema = z.enum(AUTOMATION_PERIODS);

export type AutomationPeriod = z.infer<typeof automationPeriodSchema>;

export const PERIOD_MS: Record<AutomationPeriod, number> = {
  day: 24 * 60 * 60 * 1000,
  hour: 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

export const MAX_AUTOMATION_PROMPT_CHARS = 4000;
export const MAX_AUTOMATION_NAME_CHARS = 80;
export const MAX_TRIGGER_FIELDS = 50;
export const MAX_AUTOMATION_MCP_SERVERS = 10;

/** What a webhook delivers is kept, until its run, up to this. */
export const MAX_HOOK_BODY_CHARS = 16_000;

/** Changes a run is told of, at most; the rest are counted. */
export const MAX_QUEUED_CHANGES = 200;

/** What the database holds: ids, never a ref a rename could move. */
export const storedTriggerSchema = z.discriminatedUnion("kind", [
  z.object({
    fieldIds: z.array(z.string()),
    kind: z.literal("records"),
    objectId: z.string(),
    on: z.array(recordChangeSchema).min(1),
  }),
  z.object({ every: automationPeriodSchema, kind: z.literal("schedule") }),
  z.object({ kind: z.literal("webhook") }),
]);

export type StoredTrigger = z.infer<typeof storedTriggerSchema>;

/** What woke a run, kept until it starts: ids and field ids, never a record's values. */
export const queuedChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    fieldIds: z.array(z.string()),
    change: recordChangeSchema,
    kind: z.literal("record"),
    recordId: z.string(),
  }),
  z.object({ at: z.string(), kind: z.literal("tick") }),
  z.object({ at: z.string(), body: z.string(), kind: z.literal("hook") }),
]);

export type QueuedChange = z.infer<typeof queuedChangeSchema>;

/** `trigger` is what queued the changes: under another, they are no longer its to run. */
export const automationClaimSchema = z.object({
  changes: z.array(queuedChangeSchema),
  overflow: z.number().int().nonnegative(),
  trigger: storedTriggerSchema,
});

export type AutomationClaim = z.infer<typeof automationClaimSchema>;

const triggerInput = z.discriminatedUnion("kind", [
  z.object({
    fields: z
      .array(fieldRefSchema)
      .max(MAX_TRIGGER_FIELDS)
      .default([])
      .describe("Updates only to these fields wake it; empty: any"),
    kind: z.literal("records"),
    object: objectRefSchema,
    on: z
      .array(recordChangeSchema)
      .min(1)
      .max(RECORD_CHANGES.length)
      .describe("Which record changes wake it: created, updated, deleted"),
  }),
  z.object({
    every: automationPeriodSchema.describe("How often it runs: hour, day or week"),
    kind: z.literal("schedule"),
  }),
  z.object({ kind: z.literal("webhook") }),
]);

const TRIGGER_HELP = "What wakes it: record changes, a schedule, or a webhook";

const automationTriggerSchema = z.discriminatedUnion("kind", [
  z.object({
    fields: z.array(z.object({ id: z.string(), label: z.string() })),
    kind: z.literal("records"),
    object: z.object({ id: z.string(), label: z.string(), slug: z.string() }).nullable(),
    on: z.array(recordChangeSchema),
  }),
  z.object({ every: automationPeriodSchema, kind: z.literal("schedule") }),
  z.object({ kind: z.literal("webhook"), url: z.string() }),
]);

export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_AUTOMATION_NAME_CHARS)
  .describe("What the workspace calls the automation");

const promptSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_AUTOMATION_PROMPT_CHARS)
  .describe("What the agent does each run");

const mcpServersInput = z
  .array(z.string().min(1))
  .max(MAX_AUTOMATION_MCP_SERVERS)
  .default([])
  .describe("MCP servers (mcp_servers_list) its runs may use");

const profileInput = profileRefSchema.describe(
  "The agent profile its runs use, <pluginId>/<id>, as plugins_list gives it",
);

export const automationSchema = z.object({
  canEdit: z.boolean(),
  profile: z.string().nullable(),
  mcpServers: z.array(z.object({ id: z.string(), name: z.string() })),
  createdAt: z.string(),
  id: z.string(),
  lastRun: jobSchema.nullable(),
  name: z.string(),
  owner: z.string().nullable(),
  prompt: z.string(),
  queued: z.number().int().nonnegative(),
  scope: scopeSchema,
  status: z
    .enum(["active", "paused", "maker_left"])
    .describe("maker_left: its maker is no longer a member, so it never runs"),
  trigger: automationTriggerSchema,
});

export type Automation = z.infer<typeof automationSchema>;

export const automationRefInput = z.object({
  automationId: z.uuid().describe("The automation's id"),
});

export const createAutomationInput = z.object({
  mcpServers: mcpServersInput,
  name: nameSchema,
  profile: profileInput.optional(),
  prompt: promptSchema,
  trigger: triggerInput.describe(TRIGGER_HELP),
});

export const updateAutomationInput = automationRefInput.extend({
  mcpServers: mcpServersInput.optional(),
  name: nameSchema.optional(),
  profile: profileInput.nullable().optional().describe("null: no profile"),
  prompt: promptSchema.optional(),
  trigger: triggerInput.optional().describe(TRIGGER_HELP),
});

/** The webhook's secret is answered once, by the call that makes it. */
export const createdAutomationSchema = z.object({
  automation: automationSchema,
  hookSecret: z.string().nullable(),
});

export const automationDetailSchema = z.object({
  automation: automationSchema,
  runs: z.array(jobSchema),
});
