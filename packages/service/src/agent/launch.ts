// Every session starts one way: its row, then its vault and platform session, then its first
// message. A failure retires whatever was made, so nothing half-started is listed or left running.
import type { AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { workspaceNotes } from "../agent-tools/workspace-notes";
import { preconditionFailed } from "../crm/errors";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { AgentPlatformError, agentPlatformClientError } from "./platform";
import { retireSessions } from "./retire";
import type { AgentRuntime } from "./runtime";
import { provisionSession } from "./runtime";
import { sessionPluginOff } from "./session-principal";
import { markStarted } from "./session-state";

export interface SessionLaunch {
  /** What the session is and whom it acts for; the date and the workspace's notes follow. */
  context: readonly string[];
  message: string;
  principal: AgentSessionPrincipal;
  values: Pick<
    typeof agentSession.$inferInsert,
    "budgetCents" | "kind" | "objectId" | "progressTotal" | "spec" | "title"
  >;
}

/** Answers the row as it started: running, or finished when a cancel came first. */
export const launchSession = async (
  runtime: AgentRuntime,
  workspace: WorkspaceContext,
  { context, message, principal, values }: SessionLaunch,
) => {
  const { organizationId } = workspace;
  const [pluginOff, notes] = await Promise.all([
    sessionPluginOff(organizationId, values.kind),
    workspaceNotes(workspace),
  ]);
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
  const system = [
    ...context,
    `Today is ${new Date().toISOString().slice(0, 10)} (UTC); filter dates are UTC calendar days.`,
    notes,
  ]
    .filter((part) => part !== null)
    .join("\n\n");
  try {
    const sessionId = await provisionSession(runtime.platform, row, principal.userId);
    await runtime.platform.sendEvents(sessionId, [
      { kind: "system", text: system },
      { kind: "message", text: message },
    ]);
  } catch (error) {
    await retireSessions(runtime, { agentSessionId: row.id });
    throw error instanceof AgentPlatformError ? agentPlatformClientError(error) : error;
  }
  return markStarted(runtime, row);
};
