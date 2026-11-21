import type { AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime, AgentSessionRow } from "./runtime";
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
  row: AgentSessionRow,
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

/** Starts the eve session of a row already inserted, `starting`: a failure retires the row. */
export const startInsertedSession = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  message: string,
  pageContext?: JsonObject,
) => {
  const { deliveryId, sessionId } = await createEveSession(runtime, row, message, pageContext);

  return { deliveryId, row: await markStarted(runtime, row, sessionId) };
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

  const [row] = await db
    .insert(agentSession)
    .values({ ...values, organizationId, principal, userId: principal.userId })
    .returning();

  if (!row) {
    throw new Error("The agent session wasn't created.");
  }

  return startInsertedSession(runtime, row, message, pageContext);
};
