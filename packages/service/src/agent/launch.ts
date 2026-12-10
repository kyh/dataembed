import type { JsonObject } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { preconditionFailed } from "../errors.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { agentPlatformClientError, AgentPlatformError } from "./platform.ts";
import { retireAgentSessions } from "./retire.ts";
import type { AgentRuntime, AgentSessionRow } from "./runtime.ts";
import { callerOf } from "./runtime.ts";
import { sessionPluginOff } from "./session-principal.ts";
import { markStarted } from "./session-state.ts";

export interface SessionLaunch {
  message: string;
  pageContext?: JsonObject;
  values: Pick<
    typeof agentSessions.$inferInsert,
    "budgetCents" | "kind" | "objectId" | "profile" | "progressTotal" | "scope" | "title"
  >;
}

const createEveSession = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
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

/** Starts the eve session of a row already inserted, `starting`: a failure retires the row. */
export const startInsertedSession = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  message: string,
  pageContext?: JsonObject,
) => {
  const { deliveryId, eveSessionId } = await createEveSession(runtime, row, message, pageContext);

  return { deliveryId, row: await markStarted(runtime, row, eveSessionId) };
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
    .values({ ...values, userId, workspaceId })
    .returning();

  if (!row) {
    throw new Error("The agent session wasn't created.");
  }

  return await startInsertedSession(runtime, row, message, pageContext);
};
