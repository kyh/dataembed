import type { JsonObject } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { preconditionFailed } from "../errors.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { agentPlatformClientError, AgentPlatformError } from "./platform.ts";
import type { RetiredSessions } from "./retire.ts";
import { retireAgentSessions } from "./retire.ts";
import type { AgentRuntime, AgentSessionRow } from "./runtime.ts";
import { callerOf } from "./runtime.ts";
import { sessionPluginOff } from "./session-principal.ts";
import { markStarted, requestCancel } from "./session-state.ts";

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
  failed: RetiredSessions,
) => {
  try {
    return await runtime.platform.createEveSession(callerOf(row), { pageContext, text });
  } catch (error) {
    await retireAgentSessions(runtime, failed);
    throw error instanceof AgentPlatformError ? agentPlatformClientError(error) : error;
  }
};

const movedOn = async (runtime: AgentRuntime, { id }: AgentSessionRow) => {
  const row = await db.query.agentSessions.findFirst({ where: { id } });

  if (!row || row.deletedAt !== null || row.status === "starting") {
    return null;
  }

  return row.cancelRequestedAt === null ? row : await requestCancel(runtime, row);
};

/**
 * Starts the eve session of an automation's run, its row already inserted, `starting`. A failure
 * retires the row only while it is still starting: once eve's hook has moved it on, only the answer
 * was lost, and the run has its changes, with nobody to be told to try again.
 */
export const startAutomationRun = async (
  runtime: AgentRuntime,
  row: AgentSessionRow,
  message: string,
) => {
  try {
    const { eveSessionId } = await createEveSession(runtime, row, message, undefined, {
      agentSessionId: row.id,
      status: "starting",
    });

    return await markStarted(runtime, row, eveSessionId);
  } catch (error) {
    const run = await movedOn(runtime, row);

    if (run === null) {
      throw error;
    }

    return run;
  }
};

/**
 * Answers the row as it started (running, or finished when a cancel or its turn came first) and
 * the delivery its first message is.
 */
export const launchSession = async (
  runtime: AgentRuntime,
  { userId, workspaceId }: Pick<WorkspaceContext, "userId" | "workspaceId">,
  { message, pageContext, values }: SessionLaunch,
) => {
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

  const { deliveryId, eveSessionId } = await createEveSession(runtime, row, message, pageContext, {
    agentSessionId: row.id,
  });

  return { deliveryId, row: await markStarted(runtime, row, eveSessionId) };
};
