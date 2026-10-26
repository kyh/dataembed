/**
 * Turns a request's principal (a better-auth session or a workspace API key) into the
 * `WorkspaceContext` services run with, enforcing what the procedure requires.
 */
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionTable } from "@repo/db/drizzle-schema-auth";
import { STALE_WORKSPACE_REASON } from "@repo/contract/workspace/workspace-contract";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { ApiKeyAuthResult } from "../api-keys/api-key-auth";
import type { Session } from "../auth/auth";
import { ensurePersonalWorkspace } from "../auth/auth";
import { isWorkspaceMember } from "./membership";
import type { WorkspaceAccess, WorkspaceContext } from "./workspace-context";
import { createWorkspaceContext } from "./workspace-context";

export interface RequestPrincipal {
  /** Set when the request carried a `de_…` bearer token. */
  apiKey: ApiKeyAuthResult | null;
  /**
   * The organization the caller's page shows (the browser's `WORKSPACE_HEADER`), when it sent
   * one: a session that resolves to another workspace is refused rather than acting there.
   */
  expectedOrganizationId?: string | null;
  session: Session | null;
}

const fromApiKey = (result: ApiKeyAuthResult, access: WorkspaceAccess): WorkspaceContext => {
  if (!result.ok) {
    throw new ORPCError("UNAUTHORIZED", { message: result.message });
  }
  const { key } = result;
  if (access === "session") {
    throw new ORPCError("FORBIDDEN", {
      message:
        "This needs a signed-in session: API keys can't use it. Sign in to dataembed instead.",
    });
  }
  if (access !== "any" && !key.scopes.includes(access)) {
    throw new ORPCError("FORBIDDEN", {
      message: `This API key is missing the "${access}" scope.`,
    });
  }
  return createWorkspaceContext({
    actor: { id: key.id, name: key.name, type: "api_key" },
    organizationId: key.organizationId,
    role: key.creatorRole,
    scopes: key.scopes,
  });
};

/** The organization plugin's session field (absent from better-auth's inferred session type). */
const activeOrganizationSchema = z.object({ activeOrganizationId: z.string().min(1).nullish() });

/**
 * The membership a session acts through: its active organization's; else — no active
 * organization, or the person was removed from it — their oldest membership; else — their last
 * workspace was deleted, or they were removed from every one — a new personal workspace
 * (`ensurePersonalWorkspace`: one even under concurrent requests, and no request waits for it
 * holding a pooled connection; SERVICE_UNAVAILABLE when one waits more than 15 s for another to
 * create it, while the request creating it waits for its own creation however long it takes).
 * A fallback becomes the session's active organization, so this is how a removed member gets
 * back to a workspace.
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
  const fallback =
    (await db.query.member.findFirst({
      columns: { organizationId: true, role: true },
      orderBy: { createdAt: "asc", id: "asc" },
      where: { userId: person.id },
    })) ?? (await ensurePersonalWorkspace(person));
  await db
    .update(sessionTable)
    .set({ activeOrganizationId: fallback.organizationId })
    .where(eq(sessionTable.id, sessionId));
  return fallback;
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
  session: Session | null,
  expectedOrganizationId: string | null,
): Promise<WorkspaceContext> => {
  if (!session?.user) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "You must be logged in to access this resource",
    });
  }
  const parsed = activeOrganizationSchema.safeParse(session.session);
  const membership = await membershipOf(
    session.user,
    session.session.id,
    parsed.success ? (parsed.data.activeOrganizationId ?? null) : null,
  );
  if (expectedOrganizationId && expectedOrganizationId !== membership.organizationId) {
    throw new ORPCError("CONFLICT", {
      data: { reason: STALE_WORKSPACE_REASON },
      message: (await isWorkspaceMember(expectedOrganizationId, session.user.id))
        ? "This tab shows a different workspace than the one you're signed in to now. Reload the page."
        : "This tab is showing a workspace you're no longer a member of. Reload the page.",
    });
  }
  return createWorkspaceContext({
    actor: { id: session.user.id, name: session.user.name, type: "user" },
    organizationId: membership.organizationId,
    role: membership.role,
    userId: session.user.id,
  });
};

/**
 * The caller's workspace. An API key acts in its own workspace with its scopes and its creator's
 * current role (session-only procedures refuse it); a signed-in person acts in their active
 * organization (or, when they no longer belong to it, their oldest one), with every scope and
 * their membership role — unless the request names another workspace it was meant for.
 */
export const resolveWorkspace = async (
  principal: RequestPrincipal,
  access: WorkspaceAccess,
): Promise<WorkspaceContext> =>
  principal.apiKey
    ? fromApiKey(principal.apiKey, access)
    : await fromSession(principal.session, principal.expectedOrganizationId ?? null);
