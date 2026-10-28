/**
 * Whether a principal may call a procedure, by the procedure's declared `access`
 * (`@repo/contract/access`): its callers admit the principal, the acted-for person's role now
 * reaches its role, and the principal holds its scope. Role goes before scope, so a member hears
 * the real blocker ("ask an owner or admin"), not a scope they could never grant. Each refusal
 * says what fixes it for that kind of principal.
 */
import type { Access, Scope } from "@repo/contract/access";
import { canGrantScope, roleReaches, scopeInfo } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "./workspace-context";
import { hasScope, scopeRefusal } from "./workspace-context";

/** Scopes as people read them: "Read records (records:read), Run plugins (plugins:run)". */
export const scopeList = (scopes: readonly Scope[]) =>
  scopes.map((scope) => `${scopeInfo(scope).label} (${scope})`).join(", ");

/**
 * Why a person with `role` may not hand out `scopes` (to a key they create, or an app they
 * connect: `verb`), or null when they may: their role must reach each scope's grant role.
 */
export const grantRefusal = (
  role: MemberRole | null,
  scopes: readonly Scope[],
  verb: "allow" | "grant",
) => {
  const above = scopes.filter((scope) => role === null || !canGrantScope(role, scope));
  if (above.length === 0) {
    return null;
  }
  const ownerOnly = above.every((scope) => scopeInfo(scope).grantRole === "owner");
  return `${ownerOnly ? "Only an owner" : "Only owners and admins"} can ${verb} ${scopeList(above)}.`;
};

const roleRefusal = (access: Access) =>
  access.role === "owner"
    ? "Only a workspace owner can do this."
    : "Only workspace owners and admins can do this. Ask an owner or admin.";

/** Why `workspace` may not call a procedure with `access`, or null when it may. */
const accessRefusal = (workspace: WorkspaceContext, access: Access): string | null => {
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
