import { ORPCError } from "@orpc/server";
import { accessAt } from "@repo/contract";
import type { Access, RoleRefusal, Scope } from "@repo/contract/access";
import {
  roleCeiling,
  roleRefusal,
  ROLES_HOLDING,
  scopeInfo,
  scopeReaches,
} from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";

import type { ActingContext, WorkspaceContext } from "./workspace-context.ts";

export type ProcedureCaller = Pick<ActingContext, "actor" | "role" | "scope">;

export const hasScope = (holder: Pick<ActingContext, "scope">, needed: Scope) =>
  scopeReaches(holder.scope, needed);

export const scopeName = (scope: Scope) => `${scopeInfo(scope).label} (${scope})`;

export const grantRefusal = (role: MemberRole | null, scope: Scope, verb: "allow" | "grant") =>
  role !== null && scopeReaches(roleCeiling(role), scope)
    ? null
    : `Only ${ROLES_HOLDING[scope]} can ${verb} ${scopeName(scope)}.`;

export const ADMINS_ONLY = "Only workspace owners and admins can do this. Ask an owner or admin.";

const ROLE_REFUSALS: Record<RoleRefusal, string> = {
  admins: ADMINS_ONLY,
  members:
    "Viewers read the workspace and change nothing in it. Ask an owner or admin to make you a member.",
  owners: "Only a workspace owner can do this.",
};

const SCOPE_HOLDERS: Record<ProcedureCaller["actor"]["kind"], { remedy: string; subject: string }> =
  {
    agent_session: {
      remedy: "",
      subject: "This agent session acts with the scope of the call that started it, which",
    },
    api_key: { remedy: "Create a key with it.", subject: "This key" },
    connected_app: { remedy: "Reconnect the app and allow it.", subject: "This connected app" },
    plugin: {
      remedy: "",
      subject: "This plugin acts with the scope of the key or connected app that started it, which",
    },
    user: { remedy: "", subject: "This call" },
  };

export const missingScopeHint = (caller: Pick<ProcedureCaller, "actor" | "role">, scope: Scope) =>
  scopeReaches(roleCeiling(caller.role), scope)
    ? SCOPE_HOLDERS[caller.actor.kind].remedy
    : `Only ${ROLES_HOLDING[scope]} hold it.`;

export const scopeRefusal = (caller: Pick<ProcedureCaller, "actor" | "role">, scope: Scope) => {
  const lacks = `doesn't have the ${scopeInfo(scope).label} scope (${scope}).`;
  const { remedy, subject } = SCOPE_HOLDERS[caller.actor.kind];

  return remedy === ""
    ? `${subject} ${lacks}`
    : `${subject} ${lacks} ${missingScopeHint(caller, scope)}`;
};

/** Plugin code acts for nobody (no role): it may do what any member may, with its scope. */
export const accessRefusal = (caller: ProcedureCaller, access: Access) => {
  if (access.callers === "anyone") {
    return null;
  }

  if (access.callers === "people" && caller.actor.kind !== "user") {
    return access.reason;
  }

  if (caller.actor.kind === "user" && access.callers === "agents" && access.forOneself === true) {
    return null;
  }

  const role = roleRefusal(access, caller.role);

  if (role !== null) {
    return ROLE_REFUSALS[role];
  }

  return access.callers === "people" || hasScope(caller, access.scope)
    ? null
    : scopeRefusal(caller, access.scope);
};

/** Why `workspace` can't `action` as an admin, or null. */
export const adminRefusal = (workspace: WorkspaceContext, action: string) => {
  if (!scopeReaches(roleCeiling(workspace.role), "admin")) {
    return `Only workspace owners and admins can ${action}. Ask an owner or admin.`;
  }

  return hasScope(workspace, "admin") ? null : scopeRefusal(workspace, "admin");
};

const throwRefusal = (refusal: string | null) => {
  if (refusal !== null) {
    throw new ORPCError("FORBIDDEN", { message: refusal });
  }
};

export const assertProcedureAccess = (caller: ProcedureCaller, access: Access) => {
  throwRefusal(accessRefusal(caller, access));
};

/** On top of each procedure's access, for checks that depend on the input. */
export const assertAdmin = (workspace: WorkspaceContext, action: string) => {
  throwRefusal(adminRefusal(workspace, action));
};

/** Throws when there is none, so a wrong path fails where it is resolved (at module load). */
export const procedureAccess = (...path: ProcedurePath) => {
  const declared = accessAt(path);

  if (!declared) {
    throw new Error(`No procedure at ${procedureNameOf(path)} declares an access.`);
  }

  return declared;
};
