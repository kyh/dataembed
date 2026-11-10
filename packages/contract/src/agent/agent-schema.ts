import { z } from "zod";

import { scopeSchema } from "../access";
import { jsonObjectSchema } from "../crm/value-schema";

export const AGENT_SESSION_KINDS = ["thread", "fill", "import"] as const;
export const agentSessionKindSchema = z.enum(AGENT_SESSION_KINDS);
export type AgentSessionKind = z.infer<typeof agentSessionKindSchema>;

export const AGENT_SESSION_STATUSES = ["starting", "running", "idle", "ended", "failed"] as const;
export const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);
export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/** Why a finished session ended; a stop the platform added later is stored as `other`. */
export const AGENT_SESSION_ENDINGS = [
  "endTurn",
  "cancelled",
  "budgetReached",
  "retriesExhausted",
  "refusal",
  "terminated",
  "gone",
  "other",
] as const;
export type AgentSessionEnding = (typeof AGENT_SESSION_ENDINGS)[number];

/**
 * A job keeps the scope of the call that started it, so one an API key with write started never
 * acts with its person's admin; a thread holds its person's role's ceiling.
 */
export const agentSessionPrincipalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("person"),
    scope: scopeSchema.optional(),
    userId: z.string().min(1),
  }),
]);
export type AgentSessionPrincipal = z.infer<typeof agentSessionPrincipalSchema>;

export const agentThreadSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  title: z.string(),
  updatedAt: z.string(),
});
export type AgentThread = z.infer<typeof agentThreadSchema>;

export const THREAD_MESSAGE_MAX_LENGTH = 20_000;

const threadMessage = z.string().trim().min(1).max(THREAD_MESSAGE_MAX_LENGTH);

/** Sent with the message for that turn only. */
const pageContext = jsonObjectSchema.optional();

export const startThreadInput = z.object({ context: pageContext, message: threadMessage });
export type StartThreadInput = z.infer<typeof startThreadInput>;

export const threadRefInput = z.object({ thread: z.uuid() });

export const sendThreadMessageInput = threadRefInput.extend({
  context: pageContext,
  message: threadMessage,
});
export type SendThreadMessageInput = z.infer<typeof sendThreadMessageInput>;

export const confirmThreadToolInput = threadRefInput.extend({
  denyMessage: z.string().trim().min(1).max(2000).optional(),
  result: z.enum(["allow", "deny"]),
  toolUse: z.string().min(1),
});
export type ConfirmThreadToolInput = z.infer<typeof confirmThreadToolInput>;
