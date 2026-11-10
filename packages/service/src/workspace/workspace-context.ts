// Services check only what depends on the input (`assertAdmin`): the router and the plugin APIs
// check each procedure's access first.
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

export interface AgentSessionRef {
  id: string;
  kind: AgentSessionKind;
}

export interface WorkspaceContext {
  actor: Actor;
  /** A job's progress counts the activity entries it logs, and a job may not start another. */
  agentSession: AgentSessionRef | null;
  organizationId: string;
  /** Null for plugins and system work, which no role governs. */
  role: MemberRole | null;
  /** Capped by `role`'s ceiling, so a demoted admin's key loses admin at once. */
  scope: Scope;
  /** Null only for plugins and system work. */
  userId: string | null;
}

interface CreateWorkspaceContextOptions {
  actor: Actor;
  agentSession?: AgentSessionRef | null;
  organizationId: string;
  role?: MemberRole | null;
  /** Defaults to the role's ceiling; an API key passes its scope. */
  scope?: Scope;
  userId?: string | null;
}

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

/** A better-auth role may be a comma-separated list, or unknown. */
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

/** FORBIDDEN for plugin and system work: what needs a person can't be done for nobody. */
export const actingPersonId = (workspace: WorkspaceContext): string => {
  if (workspace.userId === null) {
    throw forbidden("Only a person, or an agent acting for one, can do this.");
  }
  return workspace.userId;
};

export const hasScope = (holder: Pick<WorkspaceContext, "scope">, needed: Scope) =>
  scopeReaches(holder.scope, needed);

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

/** Only a key or a connected app holds less than its person's role allows. */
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

/** Why `workspace` can't `action` as an admin, or null. Role goes before scope. */
export const adminRefusal = (workspace: WorkspaceContext, action: string): string | null => {
  if (!scopeReaches(roleCeiling(workspace.role), "admin")) {
    return `Only workspace owners and admins can ${action}. Ask an owner or admin.`;
  }
  return hasScope(workspace, "admin") ? null : scopeRefusal(workspace, "admin");
};

/** On top of each procedure's access, for checks that depend on the input. */
export const assertAdmin = (workspace: WorkspaceContext, action: string) => {
  const refusal = adminRefusal(workspace, action);
  if (refusal !== null) {
    throw forbidden(refusal);
  }
};
