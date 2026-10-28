/**
 * The workspace a call acts in, and who acts. Every CRM service takes one as its first argument:
 * the router builds it from the call's principal (`requireWorkspace`: a session, an API key, or the
 * copilot for its person, since MCP and the copilot call through the router), and the plugin
 * runtime and background work build it with `createWorkspaceContext`. The router checks
 * each procedure's access before a service runs; services check scopes again (`assertScope`) for
 * the callers that reach them in-process (plugin code), plus the checks that depend on the input.
 */
import type { Scope } from "@repo/contract/access";
import { roleReaches, scopeInfo } from "@repo/contract/access";
import type { Actor } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { memberRoleSchema } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

export interface WorkspaceContext {
  /** Recorded on every write (`record_event.actor`, overlay provenance). */
  actor: Actor;
  organizationId: string;
  /**
   * The role, now, of the person the call acts for (`userId`). Null for plugins and system work,
   * which no role governs.
   */
  role: MemberRole | null;
  /** `"all"` for people signed in, the copilot, and core or plugin work on their behalf. */
  scopes: readonly Scope[] | "all";
  /**
   * The person the call acts for: the one signed in, the copilot's person, or an API key's
   * creator. Null only for plugins and system work.
   */
  userId: string | null;
}

export interface CreateWorkspaceContextOptions {
  actor: Actor;
  organizationId: string;
  /** The acted-for person's role (see `WorkspaceContext.role`); defaults to null. */
  role?: MemberRole | null;
  /** Defaults to `"all"`. Pass an API key's scopes to act with exactly its rights. */
  scopes?: readonly Scope[] | "all";
  userId?: string | null;
}

/** Builds a workspace context outside oRPC (plugin runtime, copilot tools, MCP, tests). */
export const createWorkspaceContext = (
  options: CreateWorkspaceContextOptions,
): WorkspaceContext => ({
  actor: options.actor,
  organizationId: options.organizationId,
  role: options.role ?? null,
  scopes: options.scopes ?? "all",
  userId: options.userId ?? null,
});

/**
 * A better-auth role value (possibly a comma-separated list, or unknown) as its strongest role:
 * owner > admin > member.
 */
export const strongestRole = (role: string | null | undefined): MemberRole => {
  let strongest: MemberRole = "member";
  for (const part of (role ?? "").split(",")) {
    const parsed = memberRoleSchema.safeParse(part.trim());
    if (parsed.success && roleReaches(parsed.data, strongest)) {
      strongest = parsed.data;
    }
  }
  return strongest;
};

/**
 * The person a call acts for. FORBIDDEN for plugin and system work, which acts for nobody: what
 * needs a person (a team change, a counted limit) can't be done for them.
 */
export const actingPersonId = (workspace: WorkspaceContext): string => {
  if (workspace.userId === null) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only a person, or an agent acting for one, can do this.",
    });
  }
  return workspace.userId;
};

export const hasScope = (workspace: WorkspaceContext, scope: Scope) =>
  workspace.scopes === "all" || workspace.scopes.includes(scope);

/** Whether the acted-for person is an owner or an admin of the workspace now. */
export const isWorkspaceAdmin = (workspace: WorkspaceContext) =>
  workspace.role !== null && roleReaches(workspace.role, "admin");

/**
 * Throws FORBIDDEN unless the acted-for person is an owner or admin now: for the checks that
 * depend on the input (an object's key), on top of what each procedure's access requires.
 */
export const assertAdmin = (workspace: WorkspaceContext, action: string) => {
  if (!isWorkspaceAdmin(workspace)) {
    throw new ORPCError("FORBIDDEN", {
      message: `Only workspace owners and admins can ${action}. Ask an owner or admin.`,
    });
  }
};

/** Throws FORBIDDEN unless the context carries `scope`. */
export const assertScope = (workspace: WorkspaceContext, scope: Scope) => {
  if (!hasScope(workspace, scope)) {
    const { label } = scopeInfo(scope);
    throw new ORPCError("FORBIDDEN", {
      message: `This key doesn't have ${label} (${scope}). An owner or admin can create a key with it.`,
    });
  }
};
