import { z } from "zod";

import { jsonObjectSchema } from "../crm/value-schema";

const THREAD_STOP_REASONS = ["endTurn", "budgetReached", "retriesExhausted", "other"] as const;

export type ThreadStopReason = (typeof THREAD_STOP_REASONS)[number];

const THREAD_TOOL_RUNNERS = ["dataembed", "sandbox", "other"] as const;

export type ThreadToolRunner = (typeof THREAD_TOOL_RUNNERS)[number];

export const threadEventSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string(),
    kind: z.literal("message"),
    role: z.enum(["person", "agent"]),
    text: z.string(),
  }),
  z.object({ id: z.string(), kind: z.literal("messageUnread"), messageId: z.string() }),
  z.object({ kind: z.literal("textStart"), messageId: z.string() }),
  z.object({ kind: z.literal("textDelta"), messageId: z.string(), text: z.string() }),
  z.object({
    id: z.string(),
    /** Secrets masked. */
    input: jsonObjectSchema,
    kind: z.literal("toolUse"),
    name: z.string(),
    runner: z.enum(THREAD_TOOL_RUNNERS),
  }),
  z.discriminatedUnion("outcome", [
    z.object({
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.enum(["done", "failed"]),
      /** What it answered, or why it failed, shortened. */
      summary: z.string(),
      toolUseId: z.string(),
    }),
    z.object({
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.literal("stopped"),
      toolUseId: z.string(),
    }),
    z.object({
      approvalId: z.string(),
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.literal("held"),
      toolUseId: z.string(),
    }),
  ]),
  z.discriminatedUnion("status", [
    z.object({ id: z.string(), kind: z.literal("status"), status: z.literal("running") }),
    z.object({
      id: z.string(),
      kind: z.literal("status"),
      status: z.literal("idle"),
      stopReason: z.enum(THREAD_STOP_REASONS),
    }),
  ]),
  z.object({
    id: z.string(),
    kind: z.literal("error"),
    message: z.string(),
    retrying: z.boolean(),
  }),
]);

export type ThreadEvent = z.infer<typeof threadEventSchema>;

/**
 * What `agent.threadEvents` streams: the thread's events, and once per connection where its
 * history ends (`caughtUp`): what follows happens live.
 */
export const threadStreamEventSchema = z.union([
  threadEventSchema,
  z.object({ kind: z.literal("caughtUp") }),
]);

export type ThreadStreamEvent = z.infer<typeof threadStreamEventSchema>;
