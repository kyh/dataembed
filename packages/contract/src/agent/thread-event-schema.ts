// A projection, so the browser never sees the platform's own types. A reconnect (`Last-Event-ID`)
// resumes after the last recorded event and may race it: the same event can arrive twice, so
// handle each by its id. A text start or delta has no id.
import { z } from "zod";

import { jsonObjectSchema } from "../crm/value-schema";

export const THREAD_STOP_REASONS = [
  "endTurn",
  "requiresAction",
  "budgetReached",
  "retriesExhausted",
  "refusal",
  "other",
] as const;
export type ThreadStopReason = (typeof THREAD_STOP_REASONS)[number];

export const THREAD_TOOL_RUNNERS = ["dataembed", "sandbox", "other"] as const;
export type ThreadToolRunner = (typeof THREAD_TOOL_RUNNERS)[number];

export const threadEventSchema = z.discriminatedUnion("kind", [
  z.object({
    id: z.string(),
    kind: z.literal("message"),
    role: z.enum(["person", "agent"]),
    text: z.string(),
  }),
  /**
   * Never recorded: an agent message begins live. Only a message seen starting takes deltas: one
   * begun before the stream opened would show from its middle.
   */
  z.object({ kind: z.literal("textStart"), messageId: z.string() }),
  /** Never recorded: the message itself replaces what its deltas built. */
  z.object({
    index: z.number().int().nonnegative(),
    kind: z.literal("textDelta"),
    messageId: z.string(),
    text: z.string(),
  }),
  z.object({
    awaitingConfirmation: z.boolean(),
    id: z.string(),
    /** Secrets masked. */
    input: jsonObjectSchema,
    kind: z.literal("toolUse"),
    name: z.string(),
    runner: z.enum(THREAD_TOOL_RUNNERS),
  }),
  z.object({
    id: z.string(),
    isError: z.boolean(),
    kind: z.literal("toolResult"),
    summary: z.string(),
    toolUseId: z.string(),
  }),
  z.object({
    approvalId: z.string(),
    id: z.string(),
    kind: z.literal("approvalPending"),
    toolUseId: z.string(),
  }),
  z.object({
    id: z.string(),
    kind: z.literal("toolConfirmation"),
    result: z.enum(["allow", "deny"]),
    toolUseId: z.string(),
  }),
  z.discriminatedUnion("status", [
    /** The agent is working. */
    z.object({ id: z.string(), kind: z.literal("status"), status: z.literal("running") }),
    /** The agent is waiting, and why: its turn ended, it needs the person, or it stopped. */
    z.object({
      id: z.string(),
      kind: z.literal("status"),
      status: z.literal("idle"),
      stopReason: z.enum(THREAD_STOP_REASONS),
    }),
    /** The session is gone: nothing follows. */
    z.object({ id: z.string(), kind: z.literal("status"), status: z.literal("ended") }),
  ]),
  z.object({
    id: z.string(),
    kind: z.literal("error"),
    message: z.string(),
    retrying: z.boolean(),
  }),
]);
export type ThreadEvent = z.infer<typeof threadEventSchema>;

/** The SSE event type that ends the history: what follows happens live. */
export const THREAD_EVENTS_READY = "ready";

export const threadEventsPath = (workspace: string, threadId: string) =>
  `/api/agent/${encodeURIComponent(workspace)}/threads/${encodeURIComponent(threadId)}/events`;
