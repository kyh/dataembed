import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import type { agentSession } from "@repo/db/drizzle-schema";

import { scheduleBackground } from "../background";
import { conflict, preconditionFailed } from "../crm/errors";
import { AGENT_UNAVAILABLE_MESSAGE, agentUnavailableReason } from "./availability";
import type { AgentCaller, AgentPlatform } from "./platform";
import { deploymentAgentPlatform } from "./platform";

export interface AgentRuntime {
  background: (task: () => Promise<void>, label: string) => void;
  platform: AgentPlatform;
}

export const deploymentAgentRuntime = (): AgentRuntime | null =>
  agentUnavailableReason() === null
    ? { background: scheduleBackground, platform: deploymentAgentPlatform() }
    : null;

export const requireRuntime = (runtime: AgentRuntime | null) => {
  if (runtime === null) {
    throw preconditionFailed(AGENT_UNAVAILABLE_MESSAGE);
  }
  return runtime;
};

export type AgentSessionRow = typeof agentSession.$inferSelect;

/** The AI Gateway model every session runs on. */
export const AGENT_MODEL = "anthropic/claude-opus-5.5";

export const actingUserOf = (row: Pick<AgentSessionRow, "principal">) =>
  agentSessionPrincipalSchema.safeParse(row.principal).data?.userId ?? null;

export const RETIRED_WHILE_STARTING =
  "It was stopped as it started: the thread was deleted, or its person or workspace is gone.";

type CalledRow = Pick<AgentSessionRow, "eveSessionNumber" | "id" | "organizationId" | "principal">;

/** Whom the row's eve session acts for; null when it stores no principal it can act as. */
export const callerOf = (row: CalledRow): AgentCaller | null => {
  const userId = actingUserOf(row);
  return userId === null
    ? null
    : {
        agentSessionId: row.id,
        eveSessionNumber: row.eveSessionNumber,
        model: AGENT_MODEL,
        organizationId: row.organizationId,
        userId,
      };
};

export const requireCaller = (row: CalledRow) => {
  const caller = callerOf(row);
  if (caller === null) {
    console.error(`[agent] session ${row.id} stores no principal it can act as`);
    throw conflict("This agent session can't act.");
  }
  return caller;
};
