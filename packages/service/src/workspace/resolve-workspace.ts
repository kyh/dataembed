/**
 * Turns a request's principal (a better-auth session or a workspace API key) into the
 * `WorkspaceContext` services run with, enforcing what the procedure requires.
 */
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { session as sessionTable } from "@repo/db/drizzle-schema-auth";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import type { ApiKeyAuthResult } from "../api-keys/api-key-auth";
import type { Session } from "../auth/auth";
import type { WorkspaceAccess, WorkspaceContext } from "./workspace-context";
import { createWorkspaceContext } from "./workspace-context";

export interface RequestPrincipal {
  /** Set when the request carried a `de_…` bearer token. */
  apiKey: ApiKeyAuthResult | null;
  session: Session | null;
}

const fromApiKey = (result: ApiKeyAuthResult, access: WorkspaceAccess): WorkspaceContext => {
  if (!result.ok) {
    throw new ORPCError("UNAUTHORIZED", { message: result.message });
  }
  const { key } = result;
  if (access === "session") {
    throw new ORPCError("FORBIDDEN", {
      message: "API keys can't manage workspace settings. Sign in to dataembed to do this.",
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
    scopes: key.scopes,
  });
};

/** The organization plugin's session field (absent from better-auth's inferred session type). */
const activeOrganizationSchema = z.object({ activeOrganizationId: z.string().min(1).nullish() });

/**
 * The membership a session acts through: its active organization's; else — no active
 * organization, or the person was removed from it — their oldest membership, which becomes the
 * session's active organization (the app has no workspace switcher, so this is how a removed
 * member gets back to their own workspace). FORBIDDEN only for someone with no membership.
 */
const membershipOf = async (
  userId: string,
  sessionId: string,
  activeOrganizationId: string | null,
) => {
  if (activeOrganizationId) {
    const active = await db.query.member.findFirst({
      columns: { organizationId: true, role: true },
      where: { organizationId: activeOrganizationId, userId },
    });
    if (active) {
      return active;
    }
  }
  const oldest = await db.query.member.findFirst({
    columns: { organizationId: true, role: true },
    orderBy: { createdAt: "asc", id: "asc" },
    where: { userId },
  });
  if (!oldest) {
    throw new ORPCError("FORBIDDEN", { message: "You don't belong to any workspace." });
  }
  await db
    .update(sessionTable)
    .set({ activeOrganizationId: oldest.organizationId })
    .where(eq(sessionTable.id, sessionId));
  return oldest;
};

const fromSession = async (session: Session | null): Promise<WorkspaceContext> => {
  if (!session?.user) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "You must be logged in to access this resource",
    });
  }
  const parsed = activeOrganizationSchema.safeParse(session.session);
  const membership = await membershipOf(
    session.user.id,
    session.session.id,
    parsed.success ? (parsed.data.activeOrganizationId ?? null) : null,
  );
  return createWorkspaceContext({
    actor: { id: session.user.id, name: session.user.name, type: "user" },
    organizationId: membership.organizationId,
    role: membership.role,
    userId: session.user.id,
  });
};

/**
 * The caller's workspace. An API key acts in its own workspace with its scopes (session-only
 * procedures refuse it); a signed-in person acts in their active organization (or, when they
 * no longer belong to it, their oldest one), with every scope and their membership role.
 */
export const resolveWorkspace = async (
  principal: RequestPrincipal,
  access: WorkspaceAccess,
): Promise<WorkspaceContext> =>
  principal.apiKey ? fromApiKey(principal.apiKey, access) : await fromSession(principal.session);
