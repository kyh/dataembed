import { defineMeta } from "@orpc/contract";
import { z } from "zod";

import type { MemberRole, OpenedAs } from "./member/member-schema.ts";

export const SCOPES = ["read", "write", "admin"] as const;

export const scopeSchema = z.enum(SCOPES);

export type Scope = z.infer<typeof scopeSchema>;

/**
 * What acts for a person without being them: our agent's session, an API key, an app they
 * connected. Every principal, requester, allowance and actor kind beyond the person derives from it.
 */
export const CREDENTIAL_KINDS = ["agent_session", "api_key", "connected_app"] as const;

export const credentialKindSchema = z.enum(CREDENTIAL_KINDS);

export type CredentialKind = z.infer<typeof credentialKindSchema>;

const SCOPE_RANK: Record<Scope, number> = { admin: 2, read: 0, write: 1 };

export const scopeReaches = (held: Scope, needed: Scope) => SCOPE_RANK[held] >= SCOPE_RANK[needed];

export const lowerScope = (a: Scope, b: Scope) => (scopeReaches(a, b) ? b : a);

/** Stored grants list every level up to theirs, so the last one known is the grant. */
export const highestScope = (granted: readonly string[]) =>
  SCOPES.findLast((scope) => granted.includes(scope)) ?? null;

export const scopesUpTo = (scope: Scope) => SCOPES.filter((known) => scopeReaches(scope, known));

export const ROLE_RANK: Record<MemberRole, number> = { admin: 2, member: 1, owner: 3, viewer: 0 };

export const roleReaches = (role: MemberRole, needed: MemberRole) =>
  ROLE_RANK[role] >= ROLE_RANK[needed];

const ROLE_CEILINGS: Record<MemberRole, Scope> = {
  admin: "admin",
  member: "write",
  owner: "admin",
  viewer: "read",
};

/** `null` is plugin and system work, which acts for nobody: it gets what a member gets. */
export const roleCeiling = (role: MemberRole | null) =>
  role === null ? "write" : ROLE_CEILINGS[role];

/** The roles whose ceiling reaches `scope`, as a sentence names them. */
export const ROLES_HOLDING: Record<Scope, string> = {
  admin: "owners and admins",
  read: "everyone in the workspace",
  write: "owners, admins and members",
};

export interface ScopeInfo {
  description: string;
  id: Scope;
  label: string;
}

const SCOPE_INFO: Record<Scope, Omit<ScopeInfo, "id">> = {
  admin: {
    description:
      "Everything Write allows, plus what owners and admins do: connect and disconnect databases and change their connections and access, delete fields whose column is gone and set an object's record key, make, reorder and delete views and save views, page layouts and queries for everyone, manage plugins, API keys, everyone's connected apps and the team, choose the model agents run on, and rename the workspace (an owner's key or app may also delete it). Owners and admins only.",
    label: "Admin",
  },
  read: {
    description:
      "Read records, their activity and related records, and the schema: objects, fields, views, page layouts, data sources and plugins; the team (names, emails and roles), jobs, approvals and the models agents can run on; run read-only SQL against the workspace's databases, on any table their connections can read. A viewer's keys and apps hold no more.",
    label: "Read",
  },
  write: {
    description:
      "Everything Read allows, plus create, import, change and delete records and add notes to them; undo your own changes; change objects and fields and their order; change views and page layouts, save queries, and make and change workspace plugins, for yourself; run plugin actions and cancel the jobs you started; see and disconnect your own connected apps; leave the workspace.",
    label: "Write",
  },
};

export const scopeInfo = (scope: Scope) => ({ id: scope, ...SCOPE_INFO[scope] });

export const SCOPE_INFOS: readonly ScopeInfo[] = SCOPES.map(scopeInfo);

export const DEFAULT_KEY_SCOPE: Scope = "write";

/** MCP tool annotations. */
interface AccessHints {
  destructive?: true;
  idempotent?: true;
  /** Reaches outside the workspace: another host, a model or search provider, an email. */
  openWorld?: true;
}

/** Exactly the keys of `contract` in `./index`. */
export type Namespace =
  | "actions"
  | "activity"
  | "ai"
  | "allowances"
  | "apiKeys"
  | "approvals"
  | "automations"
  | "bridges"
  | "connectedApps"
  | "dataSources"
  | "fields"
  | "invitations"
  | "jobs"
  | "layouts"
  | "mcpServers"
  | "members"
  | "objects"
  | "plugins"
  | "records"
  | "savedQueries"
  | "sql"
  | "threads"
  | "viewLinks"
  | "views"
  | "waitlist"
  | "workspaces";

export type InvalidationTarget = Namespace | `${Namespace}.${string}`;

/**
 * Clients read a write's `invalidates` again once it settles, failed or not: a refusal says their
 * reads are out of date. `irreversible` marks what nothing undoes, held for a person's approval
 * when an agent asks; not `destructive`, since a deleted view's undo brings it back.
 */
type AccessKind =
  | { kind: "read" }
  | {
      invalidates: readonly [InvalidationTarget, ...InvalidationTarget[]];
      irreversible?: true;
      kind: "write";
      leavesWorkspace?: true;
    };

/**
 * `ownerOnly` holds it to the workspace's owners whatever the scope. `forOneself` is what a person
 * does for themselves alone (their own layer, apps or seat): in their own session they may, a
 * viewer too; any other caller needs the scope. `visitors` opens a read to whoever opens the public
 * demo (`PUBLIC_DEMO_SLUG`), and to their copilot: name it only on what a page shows, never on what
 * names a person.
 */
export type AgentAccess = AccessHints &
  AccessKind & {
    callers: "agents";
    forOneself?: true;
    ownerOnly?: true;
    scope: Scope;
    visitors?: true;
  };

/** A plain read: any agent tool with read scope. */
export const AGENT_READ: AgentAccess = { callers: "agents", kind: "read", scope: "read" };

/** A plain read a visitor makes too, with no account, in the public demo alone. */
export const VISITOR_READ: AgentAccess = { ...AGENT_READ, visitors: true };

/** What a visitor calls: the reads marked for them, and the people's calls marked so, which act on their own threads. */
export const opensToVisitors = (access: Access) =>
  access.callers !== "anyone" &&
  access.visitors === true &&
  (access.callers === "people" || access.kind === "read");

type AgentWrite = Extract<AgentAccess, { kind: "write" }>;

/** An agent write always names its minimum scope and every read it invalidates. */
export const agentWrite = (
  scope: AgentWrite["scope"],
  invalidates: AgentWrite["invalidates"],
  hints?: Omit<AgentWrite, "scope" | "callers" | "kind" | "invalidates">,
) => ({ ...hints, callers: "agents", kind: "write", scope, invalidates }) satisfies AgentWrite;

/**
 * Meaningless or self-escalating for agents; `reason` says why, and where in the app. `adminOnly`
 * holds it to the workspace's owners and admins. `visitors` opens it in the public demo, writes too:
 * name it only on what touches nothing but the visitor's own copilot threads.
 */
export type PeopleAccess = AccessHints &
  AccessKind & {
    adminOnly?: true;
    callers: "people";
    reason: string;
    visitors?: true;
  };

/** Outside any workspace (`publicBase`), so never an agent tool. */
export type PublicAccess = AccessHints &
  AccessKind & {
    callers: "anyone";
  };

export type Access = AgentAccess | PeopleAccess | PublicAccess;

export const isIrreversible = (access: Access) =>
  access.kind === "write" && access.irreversible === true;

/** Who alone may make a call the caller's role falls short of. */
export type RoleRefusal = "admins" | "members" | "owners";

/**
 * The role half of the server's access check, shared so a page offers a control only to those
 * whose call it would take.
 */
export const roleRefusal = (access: Access, role: MemberRole | null) => {
  if (access.callers === "anyone") {
    return null;
  }

  if (access.callers === "people") {
    return (
      access.adminOnly === true && !scopeReaches(roleCeiling(role), "admin") ? "admins" : null
    ) satisfies RoleRefusal | null;
  }

  if (access.ownerOnly === true && role !== "owner") {
    return "owners" satisfies RoleRefusal | null;
  }

  if (scopeReaches(roleCeiling(role), access.scope)) {
    return null;
  }

  return (access.scope === "admin" ? "admins" : "members") satisfies RoleRefusal;
};

/** A person's own session passes `forOneself` procedures whatever their role; a visitor has only what opens to visitors. */
export const sessionMayCall = (access: Access, openedAs: OpenedAs) =>
  openedAs === "visitor"
    ? opensToVisitors(access)
    : (access.callers === "agents" && access.forOneself === true) ||
      roleRefusal(access, openedAs) === null;

/** `getAccess` is undefined for a procedure that declares none, which the middleware refuses. */
export const [access, getAccess] = defineMeta("access", (incoming: Access) => incoming);
