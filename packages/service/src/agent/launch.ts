import type { JsonObject } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { preconditionFailed } from "../errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireAgentSessions } from "./retire";
import type { AgentRuntime } from "./runtime";
import { callerOf } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markStarted } from "./session-state";

export interface SessionLaunch {
  message: string;
  pageContext?: JsonObject;
  values: Pick<
    typeof agentSessions.$inferInsert,
    "budgetCents" | "kind" | "objectId" | "progressTotal" | "scope" | "title"
  >;
}

const createEveSession = async (
  runtime: AgentRuntime,
  row: typeof agentSessions.$inferSelect,
  text: string,
  pageContext: JsonObject | undefined,
) => {
  try {
    return await runtime.platform.createEveSession(callerOf(row), { pageContext, text });
  } catch (error) {
    await retireAgentSessions(runtime, { agentSessionId: row.id });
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
  { message, pageContext, values }: SessionLaunch,
) => {
  const { userId, workspaceId } = workspace;
  const pluginOff = await sessionPluginOff(workspaceId, values.kind);

  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }

  const [row] = await db
    .insert(agentSessions)
    .values({ ...values, eveCallerId: userId, userId, workspaceId })
    .returning();

  if (!row) {
    throw new Error("The agent session wasn't created.");
  }

  const { deliveryId, eveSessionId } = await createEveSession(runtime, row, message, pageContext);

  return { deliveryId, row: await markStarted(runtime, row, eveSessionId) };
};
