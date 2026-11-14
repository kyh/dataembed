// Every session starts one way: its row, then its eve session with its first message. A failure
// retires the row, so nothing half-started is listed or left running.
import type { AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime } from "./runtime";
import { requireCaller } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markStarted } from "./session-state";

export interface SessionLaunch {
  message: string;
  pageContext?: JsonObject;
  principal: AgentSessionPrincipal;
  values: Pick<
    typeof agentSession.$inferInsert,
    "budgetCents" | "kind" | "objectId" | "progressTotal" | "title"
  >;
}

const createEveSession = async (
  runtime: AgentRuntime,
  row: typeof agentSession.$inferSelect,
  text: string,
  pageContext: JsonObject | undefined,
) => {
  try {
    return await runtime.platform.createSession(requireCaller(row), { pageContext, text });
  } catch (error) {
    await retireSessions(runtime, { agentSessionId: row.id });
    throw error instanceof AgentPlatformError ? agentPlatformClientError(error) : error;
  }
};

/**
 * Answers the row as it started (running, or finished when a cancel or its turn came first) and
 * the delivery its first message is.
 */
export const launchSession = async (
  runtime: AgentRuntime,
  workspace: WorkspaceContext,
  { message, pageContext, principal, values }: SessionLaunch,
) => {
  const { organizationId } = workspace;
  const pluginOff = await sessionPluginOff(organizationId, values.kind);
  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }
  // `context` holds nothing: what a session is told is composed each turn (`eve-agent.ts`).
  const [row] = await db
    .insert(agentSession)
    .values({ ...values, context: "", organizationId, principal, userId: principal.userId })
    .returning();
  if (!row) {
    throw new Error("The agent session wasn't created.");
  }
  const { deliveryId, sessionId } = await createEveSession(runtime, row, message, pageContext);
  return { deliveryId, row: await markStarted(runtime, row, sessionId) };
};
