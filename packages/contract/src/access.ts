/**
 * Who may call each procedure, declared once on the contract and read by everything that decides
 * or shows access: the router's middleware (`requireWorkspace` / `requireSession` in
 * `@repo/service`), the OpenAPI document, the web app (what a page offers) and the docs.
 * Client-safe.
 *
 * A call is allowed when the procedure's `callers` admit the principal, the acted-for person's
 * current role reaches `role`, and the principal holds `scope` (people signed in and the copilot
 * hold every scope).
 */
import { defineMeta } from "@orpc/contract";
import { z } from "zod";

import type { MemberRole } from "./workspace/workspace-schema";

export const SCOPE_IDS = [
  "records:read",
  "records:write",
  "schema:read",
  "schema:write",
  "plugins:run",
  "settings:manage",
  "team:manage",
  "credentials:manage",
  "workspace:delete",
] as const;

/** What an API key or a connected app may do. Admin scopes are off unless someone grants them. */
export const scopeSchema = z.enum(SCOPE_IDS);
export type Scope = z.infer<typeof scopeSchema>;

/** Whether a string (a stored scope, or one a request names) is a scope. */
export const isScope = (value: string): value is Scope => scopeSchema.safeParse(value).success;

export interface ScopeInfo {
  /** What it allows, as the key dialog and the consent page explain it. */
  description: string;
  /**
   * The role a person needs to grant it to a key or an app. The standard scopes are `member`;
   * the admin scopes `admin`, and deleting the workspace `owner`.
   */
  grantRole: MemberRole;
  id: Scope;
  label: string;
}

const SCOPE_INFO: Record<Scope, Omit<ScopeInfo, "id">> = {
  "credentials:manage": {
    description:
      "Connect databases and change their connections (passwords); set plugin secrets and AI provider keys; create, list and revoke API keys; see and revoke connected apps. Secrets you or the agent type pass through the agent's conversation.",
    grantRole: "admin",
    label: "Admin: manage credentials",
  },
  "plugins:run": {
    description:
      "Plugin actions (find records, fill AI columns, web search) and their runs. Actions on records also need Read records.",
    grantRole: "member",
    label: "Run plugins",
  },
  "records:read": {
    description:
      "List, search and read records, their activity and related records; the activity feed.",
    grantRole: "member",
    label: "Read records",
  },
  "records:write": {
    description: "Create, update and delete records; comment.",
    grantRole: "member",
    label: "Change records",
  },
  "schema:read": {
    description: "Objects, fields, views, page layouts and data sources.",
    grantRole: "member",
    label: "Read schema",
  },
  "schema:write": {
    description: "Create and change objects, fields, views and page layouts.",
    grantRole: "member",
    label: "Change schema",
  },
  "settings:manage": {
    description:
      "Rename the workspace; choose the AI model; turn plugins on or off and change their settings, including the instructions every agent reads; test, import, sync, rename and disconnect data sources and change their schemas and read/write access.",
    grantRole: "admin",
    label: "Admin: manage settings",
  },
  "team:manage": {
    description:
      "See pending invitations and their links; invite people; change roles; remove members; revoke invitations; leave the workspace.",
    grantRole: "admin",
    label: "Admin: manage team",
  },
  "workspace:delete": {
    description:
      "Delete this workspace with every record, view and credential. The agent must give the workspace's name.",
    grantRole: "owner",
    label: "Owner: delete workspace",
  },
};

/** Every scope, in the order the key dialog and the docs list them. */
export const SCOPES: readonly ScopeInfo[] = SCOPE_IDS.map((id) => ({ id, ...SCOPE_INFO[id] }));

export const scopeInfo = (scope: Scope): ScopeInfo => ({ id: scope, ...SCOPE_INFO[scope] });

/** An admin scope: off by default everywhere, and only owners and admins can grant it. */
export const isAdminScope = (scope: Scope) => SCOPE_INFO[scope].grantRole !== "member";

/** What a new API key gets unless its creator picks otherwise. */
export const DEFAULT_KEY_SCOPES: readonly Scope[] = [
  "records:read",
  "records:write",
  "schema:read",
];

/** Roles by standing: owner > admin > member. */
export const ROLE_RANK: Record<MemberRole, number> = { admin: 1, member: 0, owner: 2 };

/** Whether `role` is at least `needed` (owner > admin > member). */
export const roleReaches = (role: MemberRole, needed: MemberRole) =>
  ROLE_RANK[role] >= ROLE_RANK[needed];

/** Whether a person with `role` may hand `scope` to a key or an app (its `grantRole`). */
export const canGrantScope = (role: MemberRole, scope: Scope) =>
  roleReaches(role, SCOPE_INFO[scope].grantRole);

/** Hints on what a call does, for agents (MCP annotations) and the copilot's approvals. */
interface AccessHints {
  /** May overwrite or delete existing data. */
  destructive?: true;
  /** Calling again with the same input changes nothing further. */
  idempotent?: true;
  /** Reaches outside the workspace (another host, a model or search provider, an email). */
  openWorld?: true;
}

interface AccessBase extends AccessHints {
  /** `read` changes nothing; `write` may. */
  kind: "read" | "write";
}

/**
 * Callable by agents too: people signed in, the copilot, API keys and apps connected over OAuth.
 * `scope` null means any principal of the workspace.
 */
export interface AgentAccess extends AccessBase {
  callers: "agents";
  role: MemberRole;
  scope: Scope | null;
}

/**
 * People signed in only, because the operation is meaningless or self-escalating for anyone
 * else. `reason` says why, and where in the app a person does it. `workspace: false` marks the
 * procedures that act outside any one workspace (they need a signed-in person, not a workspace).
 */
export interface PeopleAccess extends AccessBase {
  callers: "people";
  reason: string;
  role: "member";
  scope: null;
  workspace?: false;
}

export type Access = AgentAccess | PeopleAccess;

/**
 * `.meta(access({ … }))` declares a procedure's access; `getAccess(procedure)` reads it (undefined
 * when a procedure declares none, which the middleware refuses).
 */
export const [access, getAccess] = defineMeta("access", (incoming: Access) => incoming);
