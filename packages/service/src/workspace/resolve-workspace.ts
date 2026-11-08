/**
 * Turns a request's principal (a better-auth session, a workspace API key, a connected app or the
 * copilot) and the workspace a call names into the `WorkspaceContext` services run with: the
 * workspace, the person the call acts for and their role now, and the scope it holds. What each
 * procedure requires is checked by the router (`procedure-access.ts`).
 *
 * Every call names its workspace by slug (its input's `workspace`; a page's calls name the
 * page's). A signed-in person acts there once they are checked to be a member of it. API keys,
 * connected apps and the copilot are bound to their own workspace, and are refused anywhere else.
 * The session's active organization is only the workspace the person used last: it picks where
 * the app's entry opens (`landingWorkspace`), never where a call acts.
 */
import type { BundledId } from "@repo/bundled-plugins/manifests";
import { and, asc, eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { member, organization, session as sessionTable } from "@repo/db/drizzle-schema-auth";
import { NOT_A_MEMBER_REASON } from "@repo/contract/error-data";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

import type { ApiKeyPrincipal } from "../api-keys/api-key-auth";
import type { Session } from "../auth/auth";
import type { OAuthPrincipal } from "../oauth/oauth-auth";
import type { CopilotRequestPrincipal, RequestPrincipal } from "../orpc-context";
import { isPluginEnabled } from "../plugins/installation-store";
import { standingRole } from "./membership";
import type { WorkspaceContext } from "./workspace-context";
import { createWorkspaceContext, strongestRole } from "./workspace-context";

/**
 * A key acts in its own workspace for its creator, with the creator's role now and its scope
 * capped by that role.
 */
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

/**
 * A connected app acts in its grant's workspace for the person who granted it, with their role now
 * and the token's scope the grant still holds, capped by that role, recorded as
 * "<app> via <person>".
 */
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

/** Shown as the actor of every change the copilot makes. */
const COPILOT_ACTOR_NAME = "Copilot";

/** The plugin that is the copilot's UI: turning it off closes the copilot for the workspace. */
const COPILOT_PLUGIN: BundledId = "copilot";

const COPILOT_OFF_MESSAGE = "The copilot is turned off in this workspace.";

/** What the copilot says when the person it acts for may no longer act in the workspace. */
export const NO_LONGER_A_MEMBER_MESSAGE = "You no longer have access to this workspace.";

/**
 * The copilot acting for its person, with their role now and its ceiling's scope, recorded as
 * the copilot. The person must still be a member and not banned, and the copilot on in the workspace
 * (both read on every call: an open conversation's next model step and tool call are refused
 * once its person is removed or the copilot is turned off); otherwise FORBIDDEN.
 */
export const copilotWorkspace = async ({
  organizationId,
  userId,
}: CopilotRequestPrincipal): Promise<WorkspaceContext & { role: MemberRole }> => {
  const [stored, on] = await Promise.all([
    standingRole(organizationId, userId),
    isPluginEnabled(organizationId, COPILOT_PLUGIN),
  ]);
  if (stored === null) {
    throw new ORPCError("FORBIDDEN", { message: NO_LONGER_A_MEMBER_MESSAGE });
  }
  if (!on) {
    throw new ORPCError("FORBIDDEN", { message: COPILOT_OFF_MESSAGE });
  }
  const role = strongestRole(stored);
  return {
    ...createWorkspaceContext({
      actor: { id: userId, name: COPILOT_ACTOR_NAME, type: "agent" },
      organizationId,
      role,
      userId,
    }),
    role,
  };
};

/**
 * What a signed-in person gets for a workspace they aren't a member of: one they were removed
 * from, or one that doesn't exist (the answer doesn't tell those apart).
 */
export const NOT_A_MEMBER_MESSAGE = "You're not a member of this workspace.";

/** A person's membership of the workspace with this slug; null when they aren't a member. */
export const membershipBySlug = async (userId: string, slug: string) => {
  const [row] = await db
    .select({ organizationId: organization.id, role: member.role })
    .from(organization)
    .innerJoin(member, and(eq(member.organizationId, organization.id), eq(member.userId, userId)))
    .where(eq(organization.slug, slug))
    .limit(1);
  return row ?? null;
};

/** The workspace the session used last (its active organization), if any. */
const lastUsedOf = (session: Session) => session.session.activeOrganizationId ?? null;

/**
 * Records `organizationId` as the workspace the session used last, for the app's entry to open
 * (`landingWorkspace`). Written only when it changed, so a person working in one workspace costs
 * no write per request.
 */
const rememberLastUsed = async (session: Session, organizationId: string) => {
  if (lastUsedOf(session) !== organizationId) {
    await db
      .update(sessionTable)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessionTable.id, session.session.id));
  }
};

/**
 * The workspace a signed-in person's call names (`requested`, a slug), with their role there:
 * FORBIDDEN when they aren't a member of it (removed from it, or it doesn't exist). It becomes the
 * session's last-used workspace.
 */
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

/**
 * The slug of the workspace a signed-in person's app entry opens: the one their session used
 * last, while they are still a member of it; else their oldest membership's; null when they
 * belong to none (they make one).
 */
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

/** UNAUTHORIZED for a call without a credential, or with one that was refused (saying why). */
export const unauthenticated = (
  principal: Extract<RequestPrincipal, { kind: "anonymous" | "rejected" }>,
) =>
  new ORPCError("UNAUTHORIZED", {
    message:
      principal.kind === "rejected"
        ? principal.message
        : "You must be logged in to access this resource",
  });

/** The slug of the workspace `organizationId`; NOT_FOUND once it is gone. */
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

/**
 * `workspace` once the call names it (`requested`), for a credential bound to it: FORBIDDEN, with
 * the slug to name instead, when the call names another workspace.
 */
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

/**
 * The workspace a call names (`requested`, a slug), for the caller. An API key acts in its own
 * workspace for its creator, with their role now and its scope capped by it; a connected app in
 * its grant's workspace for its grantor, likewise; the copilot for its person, with their role now
 * and its ceiling — each refused in any other workspace. A signed-in person acts in the workspace
 * named, as a member, with their role there and its ceiling (`fromSession`). Anonymous and refused
 * credentials are UNAUTHORIZED, before anything about the call is looked at; a call that names no
 * workspace is BAD_REQUEST.
 */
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
    case "copilot": {
      return await boundTo(await copilotWorkspace(principal), requested);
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
