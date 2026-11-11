// Read afresh each time it acts, like an API key: the session is live, its person still a member
// and not suspended, its plugin on. It acts with that person's role now.
import type { BundledId } from "@repo/bundled-plugins/manifests";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, user } from "@repo/db/drizzle-schema-auth";

import type { AgentRequestPrincipal } from "../orpc-context";
import { loadPluginAvailability } from "../plugins/availability";
import { grantorStanding, standingColumns } from "../workspace/standing";
import { verifyAgentToken } from "./agent-token";

/** The plugin whose feature each kind of session is: turning it off stops its sessions. */
const SESSION_PLUGIN: Record<AgentSessionKind, BundledId> = {
  fill: "ai-enrich",
  import: "web-search",
  thread: "copilot",
};

/** Why a session of this kind can't start or act now, or null when it can. */
export const sessionPluginOff = async (organizationId: string, kind: AgentSessionKind) => {
  const availability = await loadPluginAvailability(organizationId);
  return availability.refusal(SESSION_PLUGIN[kind]);
};

type SessionAuth = { ok: true; principal: AgentRequestPrincipal } | { message: string; ok: false };

const refuse = (message: string): SessionAuth => ({ message, ok: false });

const grantorOf = async (organizationId: string, userId: string) => {
  const [row] = await db
    .select(standingColumns)
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.organizationId, organizationId), eq(member.userId, userId)))
    .limit(1);
  return row;
};

export const agentSessionPrincipal = async (
  agentSessionId: string,
  organizationId: string,
  userId: string,
): Promise<SessionAuth> => {
  const [session, grantor, availability] = await Promise.all([
    db.query.agentSession.findFirst({
      columns: { cancelRequestedAt: true, deletedAt: true, kind: true, principal: true },
      where: { id: agentSessionId, organizationId },
    }),
    grantorOf(organizationId, userId),
    loadPluginAvailability(organizationId),
  ]);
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
  if (acting.data.userId !== userId) {
    return refuse("This agent session has ended.");
  }
  const person = grantorStanding("agent", grantor, new Date());
  if (person.kind !== "member") {
    return refuse(person.message);
  }
  const pluginOff = availability.refusal(SESSION_PLUGIN[session.kind]);
  if (pluginOff !== null) {
    return refuse(pluginOff);
  }
  return {
    ok: true,
    principal: {
      agentSessionId,
      kind: "agent",
      organizationId,
      role: person.role,
      scope: acting.data.scope,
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
  return await agentSessionPrincipal(agentSessionId, organizationId, userId);
};
