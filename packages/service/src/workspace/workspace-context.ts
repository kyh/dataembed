/**
 * The workspace a call acts in, and who acts. Every CRM service takes one as its first argument:
 * the router builds it from the call's principal (`requireWorkspace`: a session, an API key, an
 * app connected over OAuth, or the copilot for its person, since MCP and the copilot call through
 * the router), and the plugin runtime and background work build it with `createWorkspaceContext`.
 * The router checks each procedure's access before a service runs; services check scopes again
 * (`assertScope`) for the callers that reach them in-process (plugin code, runs), plus the checks
 * that depend on the input. Either refusal names what fixes it for the credential the call acts
 * with (`scopeRefusal`).
 */
import type { Scope, ScopeInfo } from "@repo/contract/access";
import { canGrantScope, roleReaches, scopeInfo } from "@repo/contract/access";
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
   * The person the call acts for: the one signed in, the copilot's person, an API key's creator,
   * or the person who connected the app. Null only for plugins and system work.
   */
  userId: string | null;
}

interface CreateWorkspaceContextOptions {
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

/** Whether a context (or anything holding scopes the same way) carries `scope`. */
export const hasScope = (holder: Pick<WorkspaceContext, "scopes">, scope: Scope) =>
  holder.scopes === "all" || holder.scopes.includes(scope);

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

/**
 * How a credential gets a scope it lacks. A key: a new one, which only someone whose role reaches
 * the scope's grant role can create. A connected app: its person reconnects it and allows the
 * scope, when their role may grant it; otherwise no connection of theirs can have it.
 */
export const missingScopeHint = (
  workspace: Pick<WorkspaceContext, "actor" | "role">,
  scope: ScopeInfo,
) => {
  const ownerOnly = scope.grantRole === "owner";
  switch (workspace.actor.type) {
    case "api_key": {
      return ownerOnly
        ? "Only an owner can create a key with it."
        : "An owner or admin can create a key with it.";
    }
    case "oauth": {
      return workspace.role !== null && canGrantScope(workspace.role, scope.id)
        ? "Reconnect the app and allow it."
        : `Only ${ownerOnly ? "an owner" : "an owner or admin"} can allow it, on an app they connect themselves, so this connection can't get it.`;
    }
    case "agent":
    case "plugin":
    case "system":
    case "user": {
      return "";
    }
    default: {
      throw workspace.actor.type satisfies never;
    }
  }
};

/**
 * Why `workspace` may not do what needs `scope`, worded for the credential it acts with. A plugin
 * acts with the scopes of whoever started it, and only a key or a connected app holds fewer than
 * all of them.
 */
export const scopeRefusal = (workspace: WorkspaceContext, scope: Scope) => {
  const info = scopeInfo(scope);
  const lacks = `doesn't have ${info.label} (${scope}).`;
  const hint = missingScopeHint(workspace, info);
  switch (workspace.actor.type) {
    case "api_key": {
      return `This key ${lacks} ${hint}`;
    }
    case "oauth": {
      return `This connection ${lacks} ${hint}`;
    }
    case "plugin": {
      return `This plugin acts with the scopes of the key or connected app that started it, which ${lacks}`;
    }
    case "agent":
    case "system":
    case "user": {
      return `This call ${lacks}`;
    }
    default: {
      throw workspace.actor.type satisfies never;
    }
  }
};

/** Throws FORBIDDEN unless the context carries `scope`. */
export const assertScope = (workspace: WorkspaceContext, scope: Scope) => {
  if (!hasScope(workspace, scope)) {
    throw new ORPCError("FORBIDDEN", { message: scopeRefusal(workspace, scope) });
  }
};
