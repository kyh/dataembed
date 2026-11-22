import { z } from "zod";

import { jsonObjectSchema } from "../value/value-schema";

export const AGENT_SESSION_KINDS = ["thread", "fill", "import"] as const;
const agentSessionKindSchema = z.enum(AGENT_SESSION_KINDS);

export type AgentSessionKind = z.infer<typeof agentSessionKindSchema>;

export const AGENT_SESSION_STATUSES = ["starting", "running", "idle", "ended", "failed"] as const;
const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);

export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/** Why a finished session ended, in eve's words; an outcome eve added later is stored as `other`. */
export const AGENT_SESSION_END_REASONS = [
  "endTurn",
  "cancelled",
  "budgetReached",
  "retriesExhausted",
  "gone",
  "other",
] as const;

export type AgentSessionEndReason = (typeof AGENT_SESSION_END_REASONS)[number];

export const agentThreadSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  title: z.string(),
  updatedAt: z.string(),
});

export type AgentThread = z.infer<typeof agentThreadSchema>;

const THREAD_MESSAGE_MAX_LENGTH = 20_000;

const threadMessage = z.string().trim().min(1).max(THREAD_MESSAGE_MAX_LENGTH);

const pageContext = jsonObjectSchema.optional();

export const startThreadInput = z.object({ context: pageContext, message: threadMessage });

export type StartThreadInput = z.infer<typeof startThreadInput>;

export const threadRefInput = z.object({ thread: z.uuid() });

export const sendThreadMessageInput = threadRefInput.extend({
  context: pageContext,
  message: threadMessage,
});

export type SendThreadMessageInput = z.infer<typeof sendThreadMessageInput>;
