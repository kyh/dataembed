// Read afresh each time it acts, like an API key: the session is live, its person still a member
// and not banned, its plugin on. It acts with that person's role now.
import type { BundledId } from "@repo/bundled-plugins/manifests";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import { db } from "@repo/db/drizzle-client";

import type { AgentRequestPrincipal } from "../orpc-context";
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

export const NO_LONGER_A_MEMBER_MESSAGE = "You no longer have access to this workspace.";

type SessionAuth = { ok: true; principal: AgentRequestPrincipal } | { message: string; ok: false };

const refuse = (message: string): SessionAuth => ({ message, ok: false });

const pluginOffMessage = (pluginId: BundledId) =>
  `The ${getPluginRegistry().plugins.get(pluginId)?.manifest.name ?? pluginId} plugin is turned off in this workspace.`;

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
      kind: "agent",
      organizationId,
      role: strongestRole(stored),
      scope,
      sessionKind: session.kind,
      userId,
    },
  };
};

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
