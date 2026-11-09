/**
 * What every agent session (a copilot thread or a job) is made with, and how it keeps reaching
 * dataembed. Provisioning gives a session row its platform half: a vault of its own holding a token
 * for our MCP server (`agent-token.ts`), the only way the session reaches dataembed, then the
 * session, named in the vault, with its budget and our endpoint. A token lives an hour, so it is
 * rotated before we send a session work and while it runs (the webhook and the agent cron).
 */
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

/** What the agent session services run with: the platform, and where work past the response goes. */
export interface AgentRuntime {
  /** Runs `task` after the response (`scheduleBackground`); a test runs it when it chooses. */
  background: (task: () => Promise<void>, label: string) => void;
  platform: AgentPlatform;
}

/** The deployment's runtime; null while AI is off here (`availability.ts`). */
export const deploymentAgentRuntime = (): AgentRuntime | null => {
  const platform = devAgentPlatform() ?? deploymentAgentPlatform();
  return platform && { background: scheduleBackground, platform };
};

/** The runtime, or PRECONDITION_FAILED while AI is off on this deployment. */
export const requireRuntime = (runtime: AgentRuntime | null) => {
  if (runtime === null) {
    throw new ORPCError("PRECONDITION_FAILED", { message: AGENT_UNAVAILABLE_MESSAGE });
  }
  return runtime;
};

/**
 * Where this deployment's agent sessions reach our MCP server: `AGENT_MCP_ORIGIN` (a dev tunnel,
 * since Anthropic can't reach localhost), else the app's own origin. A session's credential is
 * for exactly this URL.
 */
export const agentMcpServerUrl = () => `${env.AGENT_MCP_ORIGIN ?? APP_URL}/api/mcp`;

/** The session metadata key holding its MCP credential's id: what a rotation replaces. */
const CREDENTIAL_ID_KEY = "credential_id";

export type AgentSessionRow = typeof agentSession.$inferSelect;

const tokenFor = (row: Pick<AgentSessionRow, "id" | "organizationId">, userId: string) =>
  mintAgentToken({ agentSessionId: row.id, organizationId: row.organizationId, userId });

/** The person a session acts for, as its row stores it; null when that can't be read. */
export const actingUserOf = (row: Pick<AgentSessionRow, "principal">) =>
  agentSessionPrincipalSchema.safeParse(row.principal).data?.userId ?? null;

/**
 * Records a part of the session's platform half on its row, unless the row was retired meanwhile
 * (its thread deleted, its person or workspace gone): its purge may have read the row before this
 * part existed, so the part is left for the caller to delete. False then.
 */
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

const RETIRED_WHILE_STARTING =
  "It was stopped as it started: the thread was deleted, or its person or workspace is gone.";

/**
 * Deletes a part made for a row retired meanwhile. Nothing else names it, so a delete that fails
 * logs its id for someone to delete by hand, and the start still fails with its CONFLICT.
 */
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

/**
 * Gives the session `row` its platform half, recording each part on the row as it is made so a
 * failure can delete what was: a vault with a token for our MCP server, then the session, named in
 * the vault, with its budget and our endpoint. A row retired meanwhile gets nothing: what was made
 * for it is deleted here and the start fails (CONFLICT). Answers the platform's id for the session.
 */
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

/**
 * Replaces the token in the session's vault with a fresh one: its only way in, and an old one may
 * have expired while it sat idle. False when the session keeps no credential we can rotate.
 */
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
