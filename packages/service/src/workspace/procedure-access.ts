/**
 * Whether a principal may call a procedure, by the procedure's declared `access`
 * (`@repo/contract/access`): its callers admit the principal, an owner-only one acts for an owner,
 * and the principal's scope reaches the procedure's. Role goes before scope, so a member hears
 * the real blocker ("ask an owner or admin"), not a scope they could never grant. Each refusal
 * says what fixes it for that kind of principal.
 *
 * Two boundaries apply it: the router, to every call (`requireWorkspace`), and the plugin APIs, to
 * plugin code, which reaches the services in-process: each `ctx.records` and `ctx.objects` call is
 * held to the procedure that does the same work (`crm/plugin-apis.ts`). Services check only what
 * depends on the input.
 */
import { accessAt } from "@repo/contract";
import type { Access, Scope } from "@repo/contract/access";
import { roleCeiling, scopeInfo, scopeReaches } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "./workspace-context";
import { hasScope, scopeRefusal } from "./workspace-context";

/** A scope as people read it: "Admin (admin)". */
export const scopeName = (scope: Scope) => `${scopeInfo(scope).label} (${scope})`;

/**
 * Why a person with `role` may not hand out `scope` (to a key they create, or an app they
 * connect: `verb`), or null when they may: it must be within their role's ceiling.
 */
export const grantRefusal = (role: MemberRole | null, scope: Scope, verb: "allow" | "grant") =>
  role !== null && scopeReaches(roleCeiling(role), scope)
    ? null
    : `Only owners and admins can ${verb} ${scopeName(scope)}.`;

const OWNERS_ONLY = "Only a workspace owner can do this.";
const ADMINS_ONLY = "Only workspace owners and admins can do this. Ask an owner or admin.";

/** Who calls: the principal acting (`actor`), the acted-for person's role now, its scope. */
export type ProcedureCaller = Pick<WorkspaceContext, "actor" | "role" | "scope">;

/**
 * Why `caller` may not call a procedure with `access`, or null when it may. Plugin code acts for
 * nobody (no role): it may do what any member may, with the scope it acts with.
 */
export const accessRefusal = (caller: ProcedureCaller, access: Access): string | null => {
  if (access.callers === "anyone") {
    return null;
  }
  if (access.callers === "people") {
    return caller.actor.type === "user" ? null : access.reason;
  }
  if (access.ownerOnly === true && caller.role !== "owner") {
    return OWNERS_ONLY;
  }
  if (!scopeReaches(roleCeiling(caller.role), access.scope)) {
    return ADMINS_ONLY;
  }
  if (!hasScope(caller, access.scope)) {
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
