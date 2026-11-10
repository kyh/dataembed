// A session reaches dataembed only through the MCP token in its own vault. A token lives an hour,
// so it is rotated before we send a session work and while it runs.
import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import { and, eq, isNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";

import { APP_URL } from "../auth/app-url";
import { scheduleBackground } from "../background";
import { conflict } from "../crm/errors";
import { env } from "../env";
import { mintAgentToken } from "./agent-token";
import { AGENT_UNAVAILABLE_MESSAGE } from "./availability";
import { devAgentPlatform } from "./dev-agent-platform";
import type { AgentPlatform, AgentSession } from "./platform";
import { deploymentAgentPlatform } from "./platform";

export interface AgentRuntime {
  background: (task: () => Promise<void>, label: string) => void;
  platform: AgentPlatform;
}

export const deploymentAgentRuntime = (): AgentRuntime | null => {
  const platform = devAgentPlatform() ?? deploymentAgentPlatform();
  return platform && { background: scheduleBackground, platform };
};

export const requireRuntime = (runtime: AgentRuntime | null) => {
  if (runtime === null) {
    throw new ORPCError("PRECONDITION_FAILED", { message: AGENT_UNAVAILABLE_MESSAGE });
  }
  return runtime;
};

/** AGENT_MCP_ORIGIN is a dev tunnel: Anthropic can't reach localhost. */
export const agentMcpServerUrl = () => `${env.AGENT_MCP_ORIGIN ?? APP_URL}/api/mcp`;

const CREDENTIAL_ID_KEY = "credential_id";

export type AgentSessionRow = typeof agentSession.$inferSelect;

const tokenFor = (row: Pick<AgentSessionRow, "id" | "organizationId">, userId: string) =>
  mintAgentToken({ agentSessionId: row.id, organizationId: row.organizationId, userId });

export const actingUserOf = (row: Pick<AgentSessionRow, "principal">) =>
  agentSessionPrincipalSchema.safeParse(row.principal).data?.userId ?? null;

// A retired row's purge may have read it before this part existed, so the part is left for the
// caller to delete (false).
const recordOnLiveRow = async (
  agentSessionId: string,
  part: { vaultId: string } | { anthropicSessionId: string },
) => {
  const recorded = await db
    .update(agentSession)
    .set(part)
    .where(and(eq(agentSession.id, agentSessionId), isNull(agentSession.deletedAt)))
    .returning({ id: agentSession.id });
  return recorded.length > 0;
};

export const RETIRED_WHILE_STARTING =
  "It was stopped as it started: the thread was deleted, or its person or workspace is gone.";

/** Nothing else names the part, so a failed delete logs its id for someone to delete by hand. */
const deleteUnrecorded = async (
  part: "session" | "vault",
  id: string,
  remove: () => Promise<"deleted" | "gone">,
) => {
  try {
    await remove();
  } catch (error) {
    console.error(
      `[agent] couldn't delete the ${part} ${id} of a session stopped as it started`,
      error,
    );
  }
};

/** Records each part on the row as it is made, so a failure can delete what was. */
export const provisionSession = async (
  platform: AgentPlatform,
  row: AgentSessionRow,
  userId: string,
) => {
  const metadata = {
    agent_session_id: row.id,
    kind: row.kind,
    organization_id: row.organizationId,
  };
  const vault = await platform.createVault({
    displayName: `dataembed ${row.kind} ${row.id}`,
    metadata,
  });
  if (!(await recordOnLiveRow(row.id, { vaultId: vault.id }))) {
    await deleteUnrecorded("vault", vault.id, () => platform.deleteVault(vault.id));
    throw conflict(RETIRED_WHILE_STARTING);
  }
  const mcpServerUrl = agentMcpServerUrl();
  const credentialId = await platform.putCredential(vault.id, {
    mcpServerUrl,
    token: tokenFor(row, userId),
  });
  const session = await platform.createSession({
    budgetCents: row.budgetCents,
    mcpServerUrl,
    metadata: { ...metadata, [CREDENTIAL_ID_KEY]: credentialId },
    title: row.title,
    vaultIds: [vault.id],
  });
  if (!(await recordOnLiveRow(row.id, { anthropicSessionId: session.id }))) {
    await deleteUnrecorded("session", session.id, () => platform.deleteSession(session.id));
    await deleteUnrecorded("vault", vault.id, () => platform.deleteVault(vault.id));
    throw conflict(RETIRED_WHILE_STARTING);
  }
  return session.id;
};

/** False when the session keeps no credential we can rotate. */
export const rotateSessionToken = async (
  platform: AgentPlatform,
  row: Pick<AgentSessionRow, "id" | "organizationId" | "principal" | "vaultId">,
  session: Pick<AgentSession, "metadata">,
) => {
  const credentialId = session.metadata[CREDENTIAL_ID_KEY];
  const userId = actingUserOf(row);
  if (row.vaultId === null || credentialId === undefined || userId === null) {
    console.error(`[agent] session ${row.id} has no credential to rotate`);
    return false;
  }
  await platform.updateCredential(row.vaultId, credentialId, tokenFor(row, userId));
  return true;
};
