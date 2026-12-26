import { ORPCError } from "@orpc/server";
import type { RefusalData } from "@repo/contract/error-data";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { members, sessions, workspaces } from "@repo/db/drizzle-schema-auth";

import { lastWorkspaceIdOf } from "../auth/auth-schema.ts";
import type { Session } from "../auth/auth.ts";
import type { CredentialPrincipal, RequestPrincipal } from "../orpc-context.ts";
import { credentialWorkspace, sessionWorkspace } from "./workspace-context.ts";

/** The answer doesn't tell "removed" from "doesn't exist". */
export const NOT_A_MEMBER_MESSAGE = "You're not a member of this workspace.";

const membershipBySlug = async (userId: string, slug: string) => {
  const [row] = await db
    .select({ role: members.role, workspaceId: workspaces.id })
    .from(workspaces)
    .innerJoin(members, and(eq(members.workspaceId, workspaces.id), eq(members.userId, userId)))
    .where(eq(workspaces.slug, slug))
    .limit(1);

  return row ?? null;
};

const rememberLastUsed = async (session: Session, workspaceId: string) => {
  if (lastWorkspaceIdOf(session.session) !== workspaceId) {
    await db
      .update(sessions)
      .set({ activeWorkspaceId: workspaceId })
      .where(eq(sessions.id, session.session.id));
  }
};

const fromSession = async (session: Session, requested: string) => {
  const membership = await membershipBySlug(session.user.id, requested);

  if (membership === null) {
    throw new ORPCError("FORBIDDEN", {
      data: { reason: "not-a-member" } satisfies RefusalData,
      message: NOT_A_MEMBER_MESSAGE,
    });
  }

  await rememberLastUsed(session, membership.workspaceId);

  return sessionWorkspace(session.user, membership.workspaceId, membership.role);
};

export const landingWorkspace = async (session: Session) => {
  const memberships = await db
    .select({ slug: workspaces.slug, workspaceId: workspaces.id })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .where(eq(members.userId, session.user.id))
    .orderBy(asc(members.createdAt), asc(members.id));

  const lastUsed = lastWorkspaceIdOf(session.session);

  const landing =
    memberships.find((membership) => membership.workspaceId === lastUsed) ?? memberships[0];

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

export const slugOf = async (workspaceId: string) => {
  const row = await db.query.workspaces.findFirst({
    columns: { slug: true },
    where: { id: workspaceId },
  });

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "This workspace no longer exists." });
  }

  return row.slug;
};

const ownSlugs = new WeakMap<CredentialPrincipal, Promise<string>>();

/** Read once per principal: an agent tool call's view and its procedure's check share it. */
export const ownSlugOf = async (principal: CredentialPrincipal) => {
  const known = ownSlugs.get(principal) ?? slugOf(credentialWorkspace(principal).workspaceId);
  ownSlugs.set(principal, known);

  return await known;
};

const boundTo = async (principal: CredentialPrincipal, requested: string) => {
  const own = await ownSlugOf(principal);

  if (requested !== own) {
    throw new ORPCError("FORBIDDEN", {
      message: `This credential acts only in its own workspace: name it as "workspace": "${own}".`,
    });
  }

  return credentialWorkspace(principal);
};

/** Anonymous and refused credentials are UNAUTHORIZED before anything about the call is read. */
export const resolveWorkspace = async (principal: RequestPrincipal, requested: string | null) => {
  if (principal.kind === "anonymous" || principal.kind === "rejected") {
    throw unauthenticated(principal);
  }

  if (requested === null) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Name the workspace this call is for: its slug, as the input's workspace.",
    });
  }

  if (principal.kind === "visitor_session") {
    throw new ORPCError("FORBIDDEN", {
      message: "The public demo's copilot reads the demo and nothing else.",
    });
  }

  if (principal.kind === "user") {
    return await fromSession(principal.session, requested);
  }

  return await boundTo(principal, requested);
};
