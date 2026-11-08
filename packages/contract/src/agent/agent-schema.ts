/**
 * Agent sessions: one Claude Managed Agents session per copilot thread or background job, run for
 * the person (or the credential) that started it.
 */
import { z } from "zod";

/** What a session is for: a copilot thread, or a job (an AI fill, an import, a plugin build). */
export const AGENT_SESSION_KINDS = ["thread", "fill", "import", "plugin_build"] as const;
export const agentSessionKindSchema = z.enum(AGENT_SESSION_KINDS);
export type AgentSessionKind = z.infer<typeof agentSessionKindSchema>;

export const AGENT_SESSION_STATUSES = ["starting", "running", "idle", "ended", "failed"] as const;
export const agentSessionStatusSchema = z.enum(AGENT_SESSION_STATUSES);
export type AgentSessionStatus = z.infer<typeof agentSessionStatusSchema>;

/**
 * Who a session acts as, as `agent_session.principal` stores it (parsed on every read): the
 * person it acts for, with their role as it is when it acts.
 */
export const agentSessionPrincipalSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person"), userId: z.string().min(1) }),
]);
export type AgentSessionPrincipal = z.infer<typeof agentSessionPrincipalSchema>;
