/**
 * The workspace a call acts in, and who acts. Every CRM service takes one as its first argument:
 * the router builds it from the call's principal (`requireWorkspace`: a session, an API key, an
 * app connected over OAuth, or the copilot for its person, since MCP and the copilot call through
 * the router), and the plugin runtime and background work build it with `createWorkspaceContext`.
 * The router checks each procedure's access before a service runs, and the plugin APIs hold plugin
 * code to the same access (`procedure-access.ts`); services check only what depends on the input
 * (`assertAdmin`). Every refusal names what fixes it for the credential the call acts with
 * (`scopeRefusal`).
 */
import type { Scope } from "@repo/contract/access";
import {
  lowerScope,
  roleCeiling,
  roleReaches,
  scopeInfo,
  scopeReaches,
} from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import type { Actor } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { memberRoleSchema } from "@repo/contract/workspace/workspace-schema";

import { forbidden } from "../crm/errors";

/** One of our agent's sessions (a copilot thread or a job), as a call made in it names it. */
export interface AgentSessionRef {
  id: string;
  kind: AgentSessionKind;
}

export interface WorkspaceContext {
  /** Recorded on every write (`activity.actor`). */
  actor: Actor;
  /**
   * The agent session the call is made in, when our agent makes it: a job's progress counts the
   * activity entries it logs, and a job may not start another. Null for everyone else.
   */
  agentSession: AgentSessionRef | null;
  organizationId: string;
  /**
   * The role, now, of the person the call acts for (`userId`). Null for plugins and system work,
   * which no role governs.
   */
  role: MemberRole | null;
  /**
   * What the call may do: the credential's scope capped by `role`'s ceiling (`roleCeiling`), so a
   * demoted admin's key loses admin at once. People signed in and the copilot hold the ceiling.
   */
  scope: Scope;
  /**
   * The person the call acts for: the one signed in, the copilot's person, an API key's creator,
   * or the person who connected the app. Null only for plugins and system work.
   */
  userId: string | null;
}

interface CreateWorkspaceContextOptions {
  actor: Actor;
  /** The agent session the call is made in (see `WorkspaceContext.agentSession`); defaults to null. */
  agentSession?: AgentSessionRef | null;
  organizationId: string;
  /** The acted-for person's role (see `WorkspaceContext.role`); defaults to null. */
  role?: MemberRole | null;
  /**
   * The credential's scope, capped by the role's ceiling; defaults to the ceiling. Pass an API
   * key's scope to act with exactly its rights.
   */
  scope?: Scope;
  userId?: string | null;
}

/** Builds a workspace context outside oRPC (plugin runtime, copilot tools, MCP, tests). */
export const createWorkspaceContext = (
  options: CreateWorkspaceContextOptions,
): WorkspaceContext => {
  const role = options.role ?? null;
  const ceiling = roleCeiling(role);
  return {
    actor: options.actor,
    agentSession: options.agentSession ?? null,
    organizationId: options.organizationId,
    role,
    scope: options.scope === undefined ? ceiling : lowerScope(options.scope, ceiling),
    userId: options.userId ?? null,
  };
};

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
    throw forbidden("Only a person, or an agent acting for one, can do this.");
  }
  return workspace.userId;
};

/** Whether a context (or anything holding a scope the same way) reaches `needed`. */
export const hasScope = (holder: Pick<WorkspaceContext, "scope">, needed: Scope) =>
  scopeReaches(holder.scope, needed);

/**
 * How a credential gets a scope it lacks. When the acted-for person's role doesn't reach it, no
 * credential of theirs can hold it. Otherwise a key: a new one; a connected app: its person
 * reconnects it and allows it.
 */
export const missingScopeHint = (
  workspace: Pick<WorkspaceContext, "actor" | "role">,
  scope: Scope,
) => {
  if (!scopeReaches(roleCeiling(workspace.role), scope)) {
    return "Only owners and admins hold it.";
  }
  switch (workspace.actor.type) {
    case "api_key": {
      return "Create a key with it.";
    }
    case "oauth": {
      return "Reconnect the app and allow it.";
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
 * acts with the scope of whoever started it, and only a key or a connected app holds less than its
 * person's role allows.
 */
export const scopeRefusal = (workspace: Pick<WorkspaceContext, "actor" | "role">, scope: Scope) => {
  const lacks = `doesn't have the ${scopeInfo(scope).label} scope (${scope}).`;
  const hint = missingScopeHint(workspace, scope);
  switch (workspace.actor.type) {
    case "api_key": {
      return `This key ${lacks} ${hint}`;
    }
    case "oauth": {
      return `This connection ${lacks} ${hint}`;
    }
    case "plugin": {
      return `This plugin acts with the scope of the key or connected app that started it, which ${lacks}`;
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

/**
 * Throws FORBIDDEN unless the call holds the admin scope (so acts for an owner or admin now): for
 * the checks that depend on the input (an object's key, another person's app), on top of what
 * each procedure's access requires. Role goes before scope, as in `accessRefusal`, so a member
 * hears the real blocker.
 */
export const assertAdmin = (workspace: WorkspaceContext, action: string) => {
  if (!scopeReaches(roleCeiling(workspace.role), "admin")) {
    throw forbidden(`Only workspace owners and admins can ${action}. Ask an owner or admin.`);
  }
  if (!hasScope(workspace, "admin")) {
    throw forbidden(scopeRefusal(workspace, "admin"));
  }
};
