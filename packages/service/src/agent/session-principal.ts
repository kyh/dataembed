import type { BundledId } from "@repo/bundled-plugins/manifests";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { agentSessionPrincipalSchema } from "@repo/contract/agent/agent-schema";
import { and, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members, users } from "@repo/db/drizzle-schema-auth";

import type { AgentRequestPrincipal } from "../orpc-context";
import { loadPluginAvailability } from "../plugin/availability";
import { grantorStanding, standingColumns } from "../workspace/standing";

const SESSION_PLUGIN: Record<AgentSessionKind, BundledId> = {
  fill: "ai-enrich",
  import: "web-search",
  thread: "copilot",
};

/** Why a session of this kind can't start or act now, or null when it can. */
export const sessionPluginOff = async (workspaceId: string, kind: AgentSessionKind) => {
  const availability = await loadPluginAvailability(workspaceId);

  return availability.refusal(SESSION_PLUGIN[kind]);
};

type SessionAuth = { ok: true; principal: AgentRequestPrincipal } | { message: string; ok: false };

const refuse = (message: string) => ({ message, ok: false }) satisfies SessionAuth;

const grantorOf = async (workspaceId: string, userId: string) => {
  const [row] = await db
    .select(standingColumns)
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.workspaceId, workspaceId), eq(members.userId, userId)))
    .limit(1);

  return row;
};

export const agentSessionPrincipal = async (
  agentSessionId: string,
  workspaceId: string,
  userId: string,
) => {
  const [session, grantor, availability] = await Promise.all([
    db.query.agentSessions.findFirst({
      columns: { cancelRequestedAt: true, deletedAt: true, kind: true, principal: true },
      where: { id: agentSessionId, workspaceId },
    }),
    grantorOf(workspaceId, userId),
    loadPluginAvailability(workspaceId),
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

  const person = grantorStanding("agent", grantor);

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
      role: person.role,
      scope: acting.data.scope,
      sessionKind: session.kind,
      userId,
      workspaceId,
    },
  } satisfies SessionAuth;
};
