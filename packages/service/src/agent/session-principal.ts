/**
 * An agent session as a principal: what its token (`agent-token.ts`) acts as on `/api/mcp`, and
 * what an approval it asked for runs as. Read afresh each time it acts, like an API key: the
 * session isn't retired (deleted, or a job someone stopped), the person it acts for is still a
 * member and not banned, and the plugin its kind belongs to is on in the workspace. It acts with
 * that person's role now and its ceiling.
 */
import type { BundledId } from "@repo/bundled-plugins/manifests";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import { db } from "@repo/db/drizzle-client";

import type { CopilotRequestPrincipal } from "../orpc-context";
import { isPluginEnabled } from "../plugins/installation-store";
import { getPluginRegistry } from "../plugins/registry";
import { standingRole } from "../workspace/membership";
import { strongestRole } from "../workspace/workspace-context";
import { verifyAgentToken } from "./agent-token";

/** The plugin whose feature each kind of session is: turning it off stops its sessions. */
const SESSION_PLUGIN: Record<AgentSessionKind, BundledId> = {
  fill: "ai-enrich",
  import: "web-search",
  plugin_build: "copilot",
  thread: "copilot",
};

/** What a session is told once the person it acts for may no longer act in the workspace. */
export const NO_LONGER_A_MEMBER_MESSAGE = "You no longer have access to this workspace.";

type SessionAuth =
  | { ok: true; principal: CopilotRequestPrincipal }
  | { message: string; ok: false };

const refuse = (message: string): SessionAuth => ({ message, ok: false });

const pluginOffMessage = (pluginId: BundledId) =>
  `The ${getPluginRegistry().plugins.get(pluginId)?.manifest.name ?? pluginId} plugin is turned off in this workspace.`;

/**
 * The session `agentSessionId` of workspace `organizationId` as the principal it acts as, or why
 * it may not act. Never throws for a session that can't.
 */
export const agentSessionPrincipal = async (
  agentSessionId: string,
  organizationId: string,
): Promise<SessionAuth> => {
  const session = await db.query.agentSession.findFirst({
    columns: { cancelRequestedAt: true, deletedAt: true, kind: true, principal: true },
    where: { id: agentSessionId, organizationId },
  });
  if (!session || session.deletedAt !== null) {
    return refuse("This agent session has ended.");
  }
  if (session.cancelRequestedAt !== null) {
    return refuse("This agent session was stopped.");
  }
  const acting = agentSessionPrincipalSchema.safeParse(session.principal);
  if (!acting.success) {
    console.error(`[agent] session ${agentSessionId} stores no principal it can act as`);
    return refuse("This agent session can't act.");
  }
  const { scope, userId } = acting.data;
  const pluginId = SESSION_PLUGIN[session.kind];
  const [stored, on] = await Promise.all([
    standingRole(organizationId, userId),
    isPluginEnabled(organizationId, pluginId),
  ]);
  if (stored === null) {
    return refuse(NO_LONGER_A_MEMBER_MESSAGE);
  }
  if (!on) {
    return refuse(pluginOffMessage(pluginId));
  }
  return {
    ok: true,
    principal: {
      agentSessionId,
      kind: "copilot",
      organizationId,
      role: strongestRole(stored),
      scope,
      sessionKind: session.kind,
      userId,
    },
  };
};

/**
 * The principal a presented agent token acts as (`agentSessionPrincipal`), or why it can't: one
 * this deployment didn't mint, expired, or whose session or person may no longer act.
 */
export const authenticateAgentToken = async (token: string): Promise<SessionAuth> => {
  const verified = verifyAgentToken(token);
  if (!verified.ok) {
    return verified;
  }
  const { agentSessionId, organizationId, userId } = verified.subject;
  const session = await agentSessionPrincipal(agentSessionId, organizationId);
  if (session.ok && session.principal.userId !== userId) {
    return refuse("Invalid agent token.");
  }
  return session;
};
