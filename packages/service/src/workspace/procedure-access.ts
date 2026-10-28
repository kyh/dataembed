/**
 * Whether a principal may call a procedure, by the procedure's declared `access`
 * (`@repo/contract/access`): its callers admit the principal, the acted-for person's role now
 * reaches its role, and the principal holds its scope. Role goes before scope, so a member hears
 * the real blocker ("ask an owner or admin"), not a scope they could never grant. Each refusal
 * says what fixes it for that kind of principal.
 */
import type { Access, Scope, ScopeInfo } from "@repo/contract/access";
import { roleReaches, scopeInfo } from "@repo/contract/access";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "./workspace-context";
import { hasScope } from "./workspace-context";

const roleRefusal = (access: Access) =>
  access.role === "owner"
    ? "Only a workspace owner can do this."
    : "Only workspace owners and admins can do this. Ask an owner or admin.";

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
      return workspace.role !== null && roleReaches(workspace.role, scope.grantRole)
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

const scopeRefusal = (workspace: WorkspaceContext, scope: Scope) => {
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
    case "agent":
    case "plugin":
    case "system":
    case "user": {
      return `This call ${lacks}`;
    }
    default: {
      throw workspace.actor.type satisfies never;
    }
  }
};

/** Why `workspace` may not call a procedure with `access`, or null when it may. */
export const accessRefusal = (workspace: WorkspaceContext, access: Access): string | null => {
  if (access.callers === "people" && workspace.actor.type !== "user") {
    return access.reason;
  }
  if (workspace.role === null || !roleReaches(workspace.role, access.role)) {
    return roleRefusal(access);
  }
  if (access.scope !== null && !hasScope(workspace, access.scope)) {
    return scopeRefusal(workspace, access.scope);
  }
  return null;
};

/** Throws FORBIDDEN with the refusal's message unless `workspace` may call the procedure. */
export const assertProcedureAccess = (workspace: WorkspaceContext, access: Access) => {
  const refusal = accessRefusal(workspace, access);
  if (refusal !== null) {
    throw new ORPCError("FORBIDDEN", { message: refusal });
  }
};
