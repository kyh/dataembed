import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, session as sessionTable } from "@repo/db/drizzle-schema-auth";
import type { RefusalData } from "@repo/contract/error-data";
import { ORPCError } from "@orpc/server";

import type { Session } from "../auth/auth";
import type { CredentialPrincipal, RequestPrincipal } from "../orpc-context";
import { credentialWorkspace, sessionWorkspace, strongestRole } from "./workspace-context";

/** The answer doesn't tell "removed" from "doesn't exist". */
export const NOT_A_MEMBER_MESSAGE = "You're not a member of this workspace.";

const membershipBySlug = async (userId: string, slug: string) => {
  const [row] = await db
    .select({ organizationId: organization.id, role: member.role })
    .from(organization)
    .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, userId)))
    .where(eq(organization.slug, slug))
    .limit(1);

  return row ?? null;
};

const lastUsedOf = (session: Session) => session.session.activeOrganizationId ?? null;

const rememberLastUsed = async (session: Session, organizationId: string) => {
  if (lastUsedOf(session) !== organizationId) {
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessionTable.id, session.session.id));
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

  await rememberLastUsed(session, membership.organizationId);

  return sessionWorkspace(session.user, membership.organizationId, strongestRole(membership.role));
};

export const landingWorkspace = async (session: Session) => {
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

export const slugOf = async (organizationId: string) => {
  const row = await db.query.organization.findFirst({
    columns: { slug: true },
    where: { id: organizationId },
  });

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "This workspace no longer exists." });
  }

  return row.slug;
};

const ownSlugs = new WeakMap<CredentialPrincipal, Promise<string>>();

/** Read once per principal: an agent tool call's view and its procedure's check share it. */
export const ownSlugOf = (principal: CredentialPrincipal) => {
  const known = ownSlugs.get(principal) ?? slugOf(credentialWorkspace(principal).organizationId);
  ownSlugs.set(principal, known);

  return known;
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

  if (principal.kind === "session") {
    return await fromSession(principal.session, requested);
  }

  return await boundTo(principal, requested);
};
