// Role goes before scope, so a member hears the real blocker ("ask an owner or admin"), not a scope
// they could never grant. Two boundaries apply it: the router to every call, and the plugin APIs to
// plugin code, which reaches the services in-process. Services check only what depends on input.
import { accessAt } from "@repo/contract";
import type { Access, RoleRefusal, Scope } from "@repo/contract/access";
import { roleCeiling, roleRefusal, scopeInfo, scopeReaches } from "@repo/contract/access";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { ORPCError } from "@orpc/server";

import type { WorkspaceContext } from "./workspace-context";
import { hasScope, scopeRefusal } from "./workspace-context";

export const scopeName = (scope: Scope) => `${scopeInfo(scope).label} (${scope})`;

export const grantRefusal = (role: MemberRole | null, scope: Scope, verb: "allow" | "grant") =>
  role !== null && scopeReaches(roleCeiling(role), scope)
    ? null
    : `Only owners and admins can ${verb} ${scopeName(scope)}.`;

export const ADMINS_ONLY = "Only workspace owners and admins can do this. Ask an owner or admin.";

const ROLE_REFUSALS: Record<RoleRefusal, string> = {
  admins: ADMINS_ONLY,
  owners: "Only a workspace owner can do this.",
};

export type ProcedureCaller = Pick<WorkspaceContext, "actor" | "role" | "scope">;

/** Plugin code acts for nobody (no role): it may do what any member may, with its scope. */
export const accessRefusal = (caller: ProcedureCaller, access: Access): string | null => {
  if (access.callers === "anyone") {
    return null;
  }
  if (access.callers === "people") {
    return caller.actor.type === "user" ? null : access.reason;
  }
  const role = roleRefusal(access, caller.role);
  if (role !== null) {
    return ROLE_REFUSALS[role];
  }
  return hasScope(caller, access.scope) ? null : scopeRefusal(caller, access.scope);
};

export const assertProcedureAccess = (caller: ProcedureCaller, access: Access) => {
  const refusal = accessRefusal(caller, access);
  if (refusal !== null) {
    throw new ORPCError("FORBIDDEN", { message: refusal });
  }
};

/** Throws when there is none, so a wrong path fails where it is resolved (at module load). */
export const procedureAccess = (...path: ProcedurePath): Access => {
  const declared = accessAt(path);
  if (!declared) {
    throw new Error(`No procedure at ${procedureNameOf(path)} declares an access.`);
  }
  return declared;
};
