import type { agentSessions } from "@repo/db/drizzle-schema";

import { scheduleBackground } from "../background.ts";
import { preconditionFailed } from "../errors.ts";
import { AGENT_UNAVAILABLE_MESSAGE, agentUnavailableReason } from "./availability.ts";
import type { AgentPlatform } from "./platform.ts";
import { deploymentAgentPlatform } from "./platform.ts";

export interface AgentRuntime {
  background: (task: () => Promise<void>, label: string) => void;
  platform: AgentPlatform;
}

export const deploymentAgentRuntime = () =>
  agentUnavailableReason() === null
    ? { background: scheduleBackground, platform: deploymentAgentPlatform() }
    : null;

export const requireRuntime = (runtime: AgentRuntime | null) => {
  if (runtime === null) {
    throw preconditionFailed(AGENT_UNAVAILABLE_MESSAGE);
  }

  return runtime;
};

export type AgentSessionRow = typeof agentSessions.$inferSelect;

export const RETIRED_WHILE_STARTING =
  "It was stopped as it started: the thread was deleted, or its person or workspace is gone.";

type CalledRow = Pick<AgentSessionRow, "eveSessionNumber" | "id" | "userId" | "workspaceId">;

/** Whom the row's eve session acts for. */
export const callerOf = (row: CalledRow) => ({
  agentSessionId: row.id,
  eveSessionNumber: row.eveSessionNumber,
  userId: row.userId,
  workspaceId: row.workspaceId,
});
