import type { AgentSessionKind, AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import type { CopilotRequestPrincipal } from "../orpc-context";

/** Starts an agent session of `kind` acting for `userId`, as its row; returns its id. */
export const createAgentSession = async (
  organizationId: string,
  userId: string,
  kind: AgentSessionKind = "thread",
) => {
  const principal: AgentSessionPrincipal = { kind: "person", userId };
  const [row] = await db
    .insert(agentSession)
    .values({ budgetCents: 100, kind, organizationId, principal, title: "Test session", userId })
    .returning({ id: agentSession.id });
  if (!row) {
    throw new Error("The agent session wasn't created.");
  }
  return row.id;
};

/** The copilot as a request carries it: a live session for `userId`, checked with `role`. */
export const copilotPrincipal = async (
  organizationId: string,
  userId: string,
  role: MemberRole,
): Promise<CopilotRequestPrincipal> => ({
  agentSessionId: await createAgentSession(organizationId, userId),
  kind: "copilot",
  organizationId,
  role,
  sessionKind: "thread",
  userId,
});
