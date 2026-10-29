/**
 * Whether a principal may call a procedure, by the procedure's declared `access`
 * (`@repo/contract/access`): its callers admit the principal, the acted-for person's role now
 * reaches its role, and the principal holds its scope. Role goes before scope, so a member hears
 * the real blocker ("ask an owner or admin"), not a scope they could never grant. Each refusal
 * says what fixes it for that kind of principal.
 *
 * Two boundaries apply it: the router, to every call (`requireWorkspace`), and the plugin APIs, to
 * plugin code, which reaches the services in-process: each `ctx.records`, `ctx.objects` and
 * `ctx.runs.start` call is held to the procedure that does the same work (`crm/plugin-apis.ts`,
 * `plugins/context.ts`). Services check only what depends on the input.
 */
import { accessAt } from "@repo/contract";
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

/** Who calls: the principal acting (`actor`), the acted-for person's role now, its scopes. */
export type ProcedureCaller = Pick<WorkspaceContext, "actor" | "role" | "scopes">;

/**
 * Why `caller` may not call a procedure with `access`, or null when it may. Plugin code acts for
 * nobody (no role): it may do what any member may, with the scopes it acts with.
 */
export const accessRefusal = (caller: ProcedureCaller, access: Access): string | null => {
  if (access.callers === "people" && caller.actor.type !== "user") {
    return access.reason;
  }
  const roleAllows =
    caller.role === null ? access.role === "member" : roleReaches(caller.role, access.role);
  if (!roleAllows) {
    return roleRefusal(access);
  }
  if (access.scope !== null && !hasScope(caller, access.scope)) {
    return scopeRefusal(caller, access.scope);
  }
  return null;
};

/** Throws FORBIDDEN with the refusal's message unless `caller` may call the procedure. */
export const assertProcedureAccess = (caller: ProcedureCaller, access: Access) => {
  const refusal = accessRefusal(caller, access);
  if (refusal !== null) {
    throw new ORPCError("FORBIDDEN", { message: refusal });
  }
};

/**
 * The access the procedure at `path` declares, for a boundary that holds in-process calls to it;
 * throws when there is none, so a wrong path fails where it is resolved (at module load).
 */
export const procedureAccess = (...path: readonly string[]): Access => {
  const declared = accessAt(path);
  if (!declared) {
    throw new Error(`No procedure at ${path.join(".")} declares an access.`);
  }
  return declared;
};
