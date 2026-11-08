/**
 * Agent sessions: one Claude Managed Agents session per copilot thread or background job, run for
 * the person (or the credential) that started it.
 */
import { z } from "zod";

import { scopeSchema } from "../access";
import { jsonObjectSchema } from "../crm/value-schema";

/** What a session is for: a copilot thread, or a job (an AI fill, an import, a plugin build). */
export const AGENT_SESSION_KINDS = ["thread", "fill", "import", "plugin_build"] as const;
export const agentSessionKindSchema = z.enum(AGENT_SESSION_KINDS);
export type AgentSessionKind = z.infer<typeof agentSessionKindSchema>;

export const AGENT_SESSION_STATUSES = ["starting", "running", "idle", "ended", "failed"] as const;
export const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);
export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/**
 * Who a session acts as, as `agent_session.principal` stores it (parsed on every read): the
 * person it acts for, with their role as it is when it acts. A job keeps the scope of the call
 * that started it (`scope`), so one an API key with write started never acts with its person's
 * admin; a thread holds its person's role's ceiling.
 */
export const agentSessionPrincipalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("person"),
    scope: scopeSchema.optional(),
    userId: z.string().min(1),
  }),
]);
export type AgentSessionPrincipal = z.infer<typeof agentSessionPrincipalSchema>;

/** A person's conversation with the copilot: one agent session of kind `thread`. */
export const agentThreadSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  /** Its first message, on one line. */
  title: z.string(),
  /** When it last took a message. */
  updatedAt: z.string(),
});
export type AgentThread = z.infer<typeof agentThreadSchema>;

/** The longest message a person sends the copilot. */
export const THREAD_MESSAGE_MAX_LENGTH = 20_000;

const threadMessage = z.string().trim().min(1).max(THREAD_MESSAGE_MAX_LENGTH);

/**
 * What the person is looking at as they write (the page, its object, view, record and selection):
 * sent with the message for that turn only.
 */
const pageContext = jsonObjectSchema.optional();

export const startThreadInput = z.object({ context: pageContext, message: threadMessage });
export type StartThreadInput = z.infer<typeof startThreadInput>;

/** A thread of the person's, as the agent namespace names it. */
export const threadRefInput = z.object({ thread: z.uuid() });

export const sendThreadMessageInput = threadRefInput.extend({
  context: pageContext,
  message: threadMessage,
});
export type SendThreadMessageInput = z.infer<typeof sendThreadMessageInput>;

export const confirmThreadToolInput = threadRefInput.extend({
  /** Why not, for the agent, when the person says no. */
  denyMessage: z.string().trim().min(1).max(2000).optional(),
  result: z.enum(["allow", "deny"]),
  /** The tool call waiting on the person (`toolUse` in the thread's events). */
  toolUse: z.string().min(1),
});
export type ConfirmThreadToolInput = z.infer<typeof confirmThreadToolInput>;
