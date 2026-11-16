// A projection, so the browser never sees eve's own types. A reconnect (`lastEventId`) resumes
// after the last recorded event and may race it: the same event can arrive twice, so handle each by
// its id. A text start or delta has no id.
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
  /**
   * A person's message that settled unanswered. One the thread hasn't shown was never read (its
   * turn was stopped, or it was refused, before the message's turn came) and isn't carried into
   * the next turn: it is theirs to send again. One it has shown was read, in a session that then
   * failed.
   */
  z.object({ id: z.string(), kind: z.literal("messageUnread"), messageId: z.string() }),
  /**
   * Never recorded: an agent message begins live. Only a message seen starting takes deltas: one
   * begun before the stream opened would show from its middle.
   */
  z.object({ kind: z.literal("textStart"), messageId: z.string() }),
  /** Never recorded: the message itself replaces what its deltas built. */
  z.object({ kind: z.literal("textDelta"), messageId: z.string(), text: z.string() }),
  z.object({
    id: z.string(),
    /** Secrets masked. */
    input: jsonObjectSchema,
    kind: z.literal("toolUse"),
    name: z.string(),
    runner: z.enum(THREAD_TOOL_RUNNERS),
  }),
  /** What became of a call, once. */
  z.discriminatedUnion("outcome", [
    z.object({
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.enum(["done", "failed"]),
      /** What it answered, or why it failed, shortened. */
      summary: z.string(),
      toolUseId: z.string(),
    }),
    /** Neither done nor failed: its turn stopped first, or the model was asked again. */
    z.object({
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.literal("stopped"),
      toolUseId: z.string(),
    }),
    /** Didn't run: it can't be undone, so it waits as this approval. */
    z.object({
      approvalId: z.string(),
      id: z.string(),
      kind: z.literal("toolResult"),
      outcome: z.literal("held"),
      toolUseId: z.string(),
    }),
  ]),
  z.discriminatedUnion("status", [
    /** The agent is working. */
    z.object({ id: z.string(), kind: z.literal("status"), status: z.literal("running") }),
    /** The agent is waiting, and why: its turn ended, or it stopped. */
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
