/**
 * What the copilot panel is told of a thread as it happens: a stable projection of the agent
 * session's events, so the browser never sees the platform's own types. The relay
 * (`GET threadEventsPath(…)`) sends them as server-sent events: the thread's history, then
 * `THREAD_EVENTS_READY`, then what happens live. Each recorded event's SSE id is the platform's
 * id for it, so a reconnect (`Last-Event-ID`) resumes after the last one received; a text delta has
 * none. The same event may arrive twice (a reconnect races what it resumes): handle each by its id.
 */
import { z } from "zod";

import { jsonObjectSchema } from "../crm/value-schema";

/** Why the agent stopped and waits: done, waiting on the person, out of budget, or stuck. */
export const THREAD_STOP_REASONS = [
  "endTurn",
  "requiresAction",
  "budgetReached",
  "retriesExhausted",
  "refusal",
  "other",
] as const;
export type ThreadStopReason = (typeof THREAD_STOP_REASONS)[number];

/** Where a tool the agent called runs: dataembed's MCP tools, its sandbox, anything else. */
export const THREAD_TOOL_RUNNERS = ["dataembed", "sandbox", "other"] as const;
export type ThreadToolRunner = (typeof THREAD_TOOL_RUNNERS)[number];

export const threadEventSchema = z.discriminatedUnion("kind", [
  /** A message, whole: the person's (without its page context) or the agent's. */
  z.object({
    id: z.string(),
    kind: z.literal("message"),
    role: z.enum(["person", "agent"]),
    text: z.string(),
  }),
  /**
   * More of the agent's message `messageId` as it is written, in block `index`. Never recorded: the
   * message itself replaces what its deltas built.
   */
  z.object({
    index: z.number().int().nonnegative(),
    kind: z.literal("textDelta"),
    messageId: z.string(),
    text: z.string(),
  }),
  /** A tool the agent called; `awaitingConfirmation` until the person allows or denies it. */
  z.object({
    awaitingConfirmation: z.boolean(),
    id: z.string(),
    /** Its input, secrets masked. */
    input: jsonObjectSchema,
    kind: z.literal("toolUse"),
    name: z.string(),
    runner: z.enum(THREAD_TOOL_RUNNERS),
  }),
  /** What a tool call answered, cut to a summary. */
  z.object({
    id: z.string(),
    isError: z.boolean(),
    kind: z.literal("toolResult"),
    summary: z.string(),
    toolUseId: z.string(),
  }),
  /** A tool call that can't be undone didn't run: it waits as approval `approvalId`. */
  z.object({
    approvalId: z.string(),
    id: z.string(),
    kind: z.literal("approvalPending"),
    toolUseId: z.string(),
  }),
  /** The person's answer to a tool call that awaited it. */
  z.object({
    id: z.string(),
    kind: z.literal("toolConfirmation"),
    result: z.enum(["allow", "deny"]),
    toolUseId: z.string(),
  }),
  /** The session is working, has stopped (and why), or has ended for good. */
  z.object({
    id: z.string(),
    kind: z.literal("status"),
    status: z.enum(["running", "idle", "ended"]),
    /** Why it stopped; null unless idle. */
    stopReason: z.enum(THREAD_STOP_REASONS).nullable(),
  }),
  /** Something failed on the platform's side; `retrying` while it tries again by itself. */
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

/** Where a thread's events stream from (`text/event-stream`), for the person who started it. */
export const threadEventsPath = (workspace: string, threadId: string) =>
  `/api/agent/${encodeURIComponent(workspace)}/threads/${encodeURIComponent(threadId)}/events`;
