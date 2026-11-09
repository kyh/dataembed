// The session's active organization is only the workspace the person used last: it picks where the
// app's entry opens (`landingWorkspace`), never where a call acts.
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, session as sessionTable } from "@repo/db/drizzle-schema-auth";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { NOT_A_MEMBER_REASON } from "@repo/contract/error-data";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

import type { ApiKeyPrincipal } from "../api-keys/api-key-auth";
import type { Session } from "../auth/auth";
import type { OAuthPrincipal } from "../oauth/oauth-auth";
import type { AgentRequestPrincipal, RequestPrincipal } from "../orpc-context";
import type { WorkspaceContext } from "./workspace-context";
import { createWorkspaceContext, strongestRole } from "./workspace-context";

export const apiKeyWorkspace = (key: ApiKeyPrincipal): WorkspaceContext & { role: MemberRole } => ({
  ...createWorkspaceContext({
    actor: { id: key.id, name: key.name, type: "api_key" },
    organizationId: key.organizationId,
    role: key.creatorRole,
    scope: key.scope,
    userId: key.creatorId,
  }),
  role: key.creatorRole,
});

export const oauthWorkspace = (grant: OAuthPrincipal): WorkspaceContext & { role: MemberRole } => ({
  ...createWorkspaceContext({
    actor: { id: grant.consentId, name: grant.name, type: "oauth" },
    organizationId: grant.organizationId,
    role: grant.role,
    scope: grant.scope,
    userId: grant.userId,
  }),
  role: grant.role,
});

export const AGENT_ACTOR_NAMES: Record<AgentSessionKind, string> = {
  fill: "AI fill",
  import: "Web search",
  plugin_build: "Copilot",
  thread: "Copilot",
};

export const copilotWorkspace = ({
  agentSessionId,
  organizationId,
  role,
  scope,
  sessionKind,
  userId,
}: AgentRequestPrincipal): WorkspaceContext & { role: MemberRole } => ({
  ...createWorkspaceContext({
    actor: { id: userId, name: AGENT_ACTOR_NAMES[sessionKind], type: "agent" },
    agentSession: { id: agentSessionId, kind: sessionKind },
    organizationId,
    role,
    scope,
    userId,
  }),
  role,
});

/** The answer doesn't tell "removed" from "doesn't exist". */
export const NOT_A_MEMBER_MESSAGE = "You're not a member of this workspace.";

export const membershipBySlug = async (userId: string, slug: string) => {
  const [row] = await db
    .select({ organizationId: organization.id, role: member.role })
    .from(organization)
    .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, userId)))
    .where(eq(organization.slug, slug))
    .limit(1);
  return row ?? null;
};

const lastUsedOf = (session: Session) => session.session.activeOrganizationId ?? null;

/** Written only when it changed, so working in one workspace costs no write per request. */
const rememberLastUsed = async (session: Session, organizationId: string) => {
  if (lastUsedOf(session) !== organizationId) {
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessionTable.id, session.session.id));
  }
};

const fromSession = async (session: Session, requested: string): Promise<WorkspaceContext> => {
  const membership = await membershipBySlug(session.user.id, requested);
  if (membership === null) {
    throw new ORPCError("FORBIDDEN", {
      data: { reason: NOT_A_MEMBER_REASON },
      message: NOT_A_MEMBER_MESSAGE,
    });
  }
  await rememberLastUsed(session, membership.organizationId);
  return createWorkspaceContext({
    actor: { id: session.user.id, name: session.user.name, type: "user" },
    organizationId: membership.organizationId,
    role: strongestRole(membership.role),
    userId: session.user.id,
  });
};

export const landingWorkspace = async (session: Session): Promise<string | null> => {
  const memberships = await db
    .select({ organizationId: organization.id, slug: organization.slug })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, session.user.id))
    .orderBy(asc(member.createdAt), asc(member.id));
  const lastUsed = lastUsedOf(session);
  const landing =
    memberships.find((membership) => membership.organizationId === lastUsed) ?? memberships[0];
  return landing?.slug ?? null;
};

export const unauthenticated = (
  principal: Extract<RequestPrincipal, { kind: "anonymous" | "rejected" }>,
) =>
  new ORPCError("UNAUTHORIZED", {
    message:
      principal.kind === "rejected"
        ? principal.message
        : "You must be logged in to access this resource",
  });

const slugOf = async (organizationId: string) => {
  const row = await db.query.organization.findFirst({
    columns: { slug: true },
    where: { id: organizationId },
  });
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "This workspace no longer exists." });
  }
  return row.slug;
};

const boundTo = async <TWorkspace extends WorkspaceContext>(
  workspace: TWorkspace,
  requested: string,
): Promise<TWorkspace> => {
  const own = await slugOf(workspace.organizationId);
  if (requested !== own) {
    throw new ORPCError("FORBIDDEN", {
      message: `This credential acts only in its own workspace: name it as "workspace": "${own}".`,
    });
  }
  return workspace;
};

/** Anonymous and refused credentials are UNAUTHORIZED before anything about the call is read. */
export const resolveWorkspace = async (
  principal: RequestPrincipal,
  requested: string | null,
): Promise<WorkspaceContext> => {
  if (principal.kind === "anonymous" || principal.kind === "rejected") {
    throw unauthenticated(principal);
  }
  if (requested === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Name the workspace this call is for: its slug, as the input's workspace.",
    });
  }
  switch (principal.kind) {
    case "api_key": {
      return await boundTo(apiKeyWorkspace(principal.key), requested);
    }
    case "agent": {
      return await boundTo(copilotWorkspace(principal), requested);
    }
    case "oauth": {
      return await boundTo(oauthWorkspace(principal.grant), requested);
    }
    case "session": {
      return await fromSession(principal.session, requested);
    }
    default: {
      throw principal satisfies never;
    }
  }
};
