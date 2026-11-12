// Every session starts one way: its row, then its eve session with its first message. A failure
// retires the row, so nothing half-started is listed or left running.
import type { AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { workspaceNotes } from "../agent-tools/workspace-notes";
import { preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime } from "./runtime";
import { requireCaller } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markStarted } from "./session-state";

export interface SessionLaunch {
  /** What the session is and whom it acts for; the date and the workspace's notes follow. */
  context: readonly string[];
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

/** Answers the row as it started: running, or finished when a cancel or its turn came first. */
export const launchSession = async (
  runtime: AgentRuntime,
  workspace: WorkspaceContext,
  { context, message, pageContext, principal, values }: SessionLaunch,
) => {
  const { organizationId } = workspace;
  const [pluginOff, notes] = await Promise.all([
    sessionPluginOff(organizationId, values.kind),
    workspaceNotes(workspace),
  ]);
  if (pluginOff !== null) {
    throw preconditionFailed(pluginOff);
  }
  const system = [
    ...context,
    `Today is ${new Date().toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
    notes,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
  const [row] = await db
    .insert(agentSession)
    .values({ ...values, context: system, organizationId, principal, userId: principal.userId })
    .returning();
  if (!row) {
    throw new Error("The agent session wasn't created.");
  }
  return markStarted(runtime, row, await createEveSession(runtime, row, message, pageContext));
};
