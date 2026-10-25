/**
 * The workspace a call acts in, and who acts. Every CRM service takes one as its first argument:
 * oRPC routers build it from the session or API key (`requireWorkspace`), and the plugin runtime,
 * the copilot's tools and the MCP server build it with `createWorkspaceContext`. Services check
 * scopes themselves, so every caller gets the same authorization whatever door it came through.
 */
import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import type { Actor } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";

export interface WorkspaceContext {
  /** Recorded on every write (`record_event.actor`, overlay provenance). */
  actor: Actor;
  organizationId: string;
  /**
   * The membership role as better-auth stores it (`owner`, `admin`, `member`, or a
   * comma-separated list): the signed-in person's, or for an API key its creator's current one.
   * Null for plugins and system work, which are governed by scopes, and for the copilot.
   */
  role: string | null;
  /** `"all"` for people signed in to the workspace and for core/plugin work on their behalf. */
  scopes: readonly ApiKeyScope[] | "all";
  /** The signed-in user, when there is one (null for API keys, plugins and system work). */
  userId: string | null;
}

/** What a procedure needs: an API-key scope, any principal, or a signed-in person. */
export type WorkspaceAccess = ApiKeyScope | "any" | "session";

export interface CreateWorkspaceContextOptions {
  actor: Actor;
  organizationId: string;
  /** The person's membership role (see `WorkspaceContext.role`); defaults to null. */
  role?: string | null;
  /** Defaults to `"all"`. Pass an API key's scopes to act with exactly its rights. */
  scopes?: readonly ApiKeyScope[] | "all";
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

export const hasScope = (workspace: WorkspaceContext, scope: ApiKeyScope) =>
  workspace.scopes === "all" || workspace.scopes.includes(scope);

/**
 * Throws FORBIDDEN unless a signed-in person is acting: connecting databases, API keys and AI
 * settings handle credentials, so neither API keys, plugins nor the copilot may change them.
 */
export const assertPerson = (workspace: WorkspaceContext) => {
  if (workspace.actor.type !== "user" || workspace.userId === null) {
    throw new ORPCError("FORBIDDEN", {
      message: "Only people signed in to the workspace can change this.",
    });
  }
};

const ADMIN_ROLES: ReadonlySet<string> = new Set(["owner", "admin"]);

/** Whether a better-auth role value (possibly a comma-separated list) includes owner or admin. */
export const isAdminRole = (role: string | null) =>
  role !== null && role.split(",").some((part) => ADMIN_ROLES.has(part.trim()));

/**
 * Throws FORBIDDEN unless an admin acts: a person (signed in, or through the copilot) must be the
 * workspace's owner or an admin to `action` ("manage API keys", "delete objects", …), and an API
 * key acts with its creator's current role, so a key made by an admin who was since demoted can't.
 * Plugins and system work aren't people: their scopes decide (callers check those separately).
 */
export const assertAdmin = (workspace: WorkspaceContext, action: string) => {
  const actsForPerson = workspace.userId !== null || workspace.actor.type === "api_key";
  if (actsForPerson && !isAdminRole(workspace.role)) {
    throw new ORPCError("FORBIDDEN", { message: `Only workspace admins can ${action}.` });
  }
};

/** Throws FORBIDDEN unless the context carries `scope`. */
export const assertScope = (workspace: WorkspaceContext, scope: ApiKeyScope) => {
  if (!hasScope(workspace, scope)) {
    throw new ORPCError("FORBIDDEN", {
      message: `This API key is missing the "${scope}" scope.`,
    });
  }
};
