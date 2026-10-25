/**
 * Turns a request's principal (a better-auth session or a workspace API key) into the
 * `WorkspaceContext` services run with, enforcing what the procedure requires.
 */
import { db } from "@repo/db/drizzle-client";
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

const fromSession = async (session: Session | null): Promise<WorkspaceContext> => {
  if (!session?.user) {
    throw new ORPCError("UNAUTHORIZED", {
      message: "You must be logged in to access this resource",
    });
  }
  const parsed = activeOrganizationSchema.safeParse(session.session);
  const organizationId = parsed.success ? parsed.data.activeOrganizationId : null;
  if (!organizationId) {
    throw new ORPCError("FORBIDDEN", { message: "Choose a workspace first." });
  }
  const membership = await db.query.member.findFirst({
    columns: { id: true },
    where: { organizationId, userId: session.user.id },
  });
  if (!membership) {
    throw new ORPCError("FORBIDDEN", { message: "You are not a member of this workspace." });
  }
  return createWorkspaceContext({
    actor: { id: session.user.id, name: session.user.name, type: "user" },
    organizationId,
    userId: session.user.id,
  });
};

/**
 * The caller's workspace. An API key acts in its own workspace with its scopes (session-only
 * procedures refuse it); a signed-in person acts in their active organization, after a
 * membership check, with every scope.
 */
export const resolveWorkspace = async (
  principal: RequestPrincipal,
  access: WorkspaceAccess,
): Promise<WorkspaceContext> =>
  principal.apiKey ? fromApiKey(principal.apiKey, access) : await fromSession(principal.session);
