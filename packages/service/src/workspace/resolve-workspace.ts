/**
 * Turns a request's principal (a better-auth session, a workspace API key, a connected app or the
 * copilot) into the `WorkspaceContext` services run with: the workspace, the person the call acts
 * for and their role now, and the scopes it holds. What each procedure requires is checked by the
 * router (`procedure-access.ts`).
 */
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionTable } from "@repo/db/drizzle-schema-auth";
import {
  STALE_TAB_MESSAGE,
  STALE_WORKSPACE_REASON,
} from "@repo/contract/workspace/workspace-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { COPILOT_ACTOR_NAME } from "../agent-tools/copilot-auth";
import type { ApiKeyPrincipal } from "../api-keys/api-key-auth";
import type { Session } from "../auth/auth";
import { ensurePersonalWorkspace } from "../crm/team";
import type { OAuthPrincipal } from "../oauth/oauth-auth";
import type { CopilotRequestPrincipal, RequestPrincipal } from "../orpc-context";
import { isWorkspaceMember, standingRole } from "./membership";
import type { WorkspaceContext } from "./workspace-context";
import { createWorkspaceContext, strongestRole } from "./workspace-context";

/** A key acts in its own workspace for its creator, with the creator's role now and its scopes. */
export const apiKeyWorkspace = (key: ApiKeyPrincipal): WorkspaceContext & { role: MemberRole } => ({
  ...createWorkspaceContext({
    actor: { id: key.id, name: key.name, type: "api_key" },
    organizationId: key.organizationId,
    scopes: key.scopes,
    userId: key.creatorId,
  }),
  role: key.creatorRole,
});

/**
 * A connected app acts in its grant's workspace for the person who granted it, with their role now
 * and the token's scopes the grant still holds, recorded as "<app> via <person>".
 */
export const oauthWorkspace = (grant: OAuthPrincipal): WorkspaceContext & { role: MemberRole } => ({
  ...createWorkspaceContext({
    actor: { id: grant.consentId, name: grant.name, type: "oauth" },
    organizationId: grant.organizationId,
    scopes: grant.scopes,
    userId: grant.userId,
  }),
  role: grant.role,
});

/** What the copilot says when the person it acts for may no longer act in the workspace. */
export const NO_LONGER_A_MEMBER_MESSAGE = "You no longer have access to this workspace.";

/**
 * The copilot acting for its person, with their role now and every scope, recorded as the
 * copilot. The person must still be a member and not banned (one query, on every call: a removed
 * person's open conversation stops at its next tool call); otherwise FORBIDDEN.
 */
export const copilotWorkspace = async ({
  organizationId,
  userId,
}: CopilotRequestPrincipal): Promise<WorkspaceContext & { role: MemberRole }> => {
  const stored = await standingRole(organizationId, userId);
  if (stored === null) {
    throw new ORPCError("FORBIDDEN", { message: NO_LONGER_A_MEMBER_MESSAGE });
  }
  const role = strongestRole(stored);
  return {
    ...createWorkspaceContext({
      actor: { id: userId, name: COPILOT_ACTOR_NAME, type: "agent" },
      organizationId,
      userId,
    }),
    role,
  };
};

/** The organization plugin's session field (absent from better-auth's inferred session type). */
const activeOrganizationSchema = z.object({ activeOrganizationId: z.string().min(1).nullish() });

/**
 * The membership a session acts through: its active organization's; else — no active
 * organization yet (a new session), or the person was removed from it — their oldest membership,
 * or — their last workspace was deleted, or they were removed from every one — a new personal
 * workspace (both `ensurePersonalWorkspace`: one even under concurrent requests, and no request
 * waits for it holding a pooled connection; SERVICE_UNAVAILABLE when one waits more than 15 s for
 * another to create it, while the request creating it waits for its own creation however long it
 * takes). A fallback becomes the session's active organization, so this is how a new session
 * lands in a workspace and a removed member gets back to one.
 */
const membershipOf = async (
  person: Session["user"],
  sessionId: string,
  activeOrganizationId: string | null,
) => {
  if (activeOrganizationId) {
    const active = await db.query.member.findFirst({
      columns: { organizationId: true, role: true },
      where: { organizationId: activeOrganizationId, userId: person.id },
    });
    if (active) {
      return active;
    }
  }
  const fallback = await ensurePersonalWorkspace(person);
  await db
    .update(sessionTable)
    .set({ activeOrganizationId: fallback.organizationId })
    .where(eq(sessionTable.id, sessionId));
  return fallback;
};

/** The membership a signed-in person's session acts through now (see `membershipOf`). */
export const sessionWorkspace = (session: Session) => {
  const parsed = activeOrganizationSchema.safeParse(session.session);
  return membershipOf(
    session.user,
    session.session.id,
    parsed.success ? (parsed.data.activeOrganizationId ?? null) : null,
  );
};

/**
 * The session's workspace (see `membershipOf`). When the page that sent the request was showing
 * another workspace — the person was removed from it and the session fell back to their own, or
 * the session moved on (accepting an invitation makes that workspace active) — CONFLICT: the
 * request was meant for that workspace and never acts in this one, whether or not the person
 * still belongs to it; the message says which. The session already points at its workspace, so a
 * reload shows it. The CONFLICT carries `data.reason` `STALE_WORKSPACE_REASON`, so the browser
 * can tell it from other CONFLICTs.
 */
const fromSession = async (
  session: Session,
  expectedOrganizationId: string | null,
): Promise<WorkspaceContext> => {
  const membership = await sessionWorkspace(session);
  if (expectedOrganizationId && expectedOrganizationId !== membership.organizationId) {
    throw new ORPCError("CONFLICT", {
      data: { reason: STALE_WORKSPACE_REASON },
      message: (await isWorkspaceMember(expectedOrganizationId, session.user.id))
        ? STALE_TAB_MESSAGE
        : "This tab is showing a workspace you're no longer a member of. Reload the page.",
    });
  }
  return createWorkspaceContext({
    actor: { id: session.user.id, name: session.user.name, type: "user" },
    organizationId: membership.organizationId,
    role: strongestRole(membership.role),
    userId: session.user.id,
  });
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

/**
 * The caller's workspace. An API key acts in its own workspace for its creator, with their role
 * now and its scopes; a connected app in its grant's workspace for its grantor, likewise; the
 * copilot for its person, with their role now and every scope; a
 * signed-in person acts in their active organization (or, when they no
 * longer belong to it, their oldest one), with every scope and their membership role — unless
 * the request names another workspace it was meant for (`expectedOrganizationId`, the browser's
 * `WORKSPACE_HEADER`): then CONFLICT. Anonymous and rejected credentials are UNAUTHORIZED.
 */
export const resolveWorkspace = async (
  principal: RequestPrincipal,
  expectedOrganizationId: string | null,
): Promise<WorkspaceContext> => {
  switch (principal.kind) {
    case "anonymous":
    case "rejected": {
      throw unauthenticated(principal);
    }
    case "api_key": {
      return apiKeyWorkspace(principal.key);
    }
    case "copilot": {
      return await copilotWorkspace(principal);
    }
    case "oauth": {
      return oauthWorkspace(principal.grant);
    }
    case "session": {
      return await fromSession(principal.session, expectedOrganizationId);
    }
    default: {
      throw principal satisfies never;
    }
  }
};
