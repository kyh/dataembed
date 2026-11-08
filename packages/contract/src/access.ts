/**
 * Who may call each procedure, declared once on the contract and read by everything that decides
 * or shows access: the router's middleware (`requireWorkspace` / `requireSession` / `allowAnyone`
 * in `@repo/service`), the OpenAPI document, the web app (what a page offers) and the docs.
 * Client-safe.
 *
 * Three scopes, each including the one below: read < write < admin. A call is allowed when the
 * procedure's `callers` admit the principal and the principal's scope reaches the procedure's. A
 * principal holds its credential's scope capped by the acted-for person's role now
 * (`roleCeiling`): people signed in and the copilot hold the ceiling itself.
 */
import { defineMeta } from "@orpc/contract";
import { z } from "zod";

import type { MemberRole } from "./workspace/workspace-schema";

export const SCOPES = ["read", "write", "admin"] as const;

/** What an API key, a connected app or the person a call acts for may do. */
export const scopeSchema = z.enum(SCOPES);
export type Scope = z.infer<typeof scopeSchema>;

const SCOPE_RANK: Record<Scope, number> = { admin: 2, read: 0, write: 1 };

/** Whether holding `held` allows what needs `needed`: admin ⊇ write ⊇ read. */
export const scopeReaches = (held: Scope, needed: Scope) => SCOPE_RANK[held] >= SCOPE_RANK[needed];

/** The lower of two scopes. */
export const lowerScope = (a: Scope, b: Scope): Scope => (scopeReaches(a, b) ? b : a);

/**
 * The highest of the scopes a credential was granted, or null when none of them is one: stored
 * grants list every level up to theirs (an app asks for each by name), and other strings parse to
 * nothing.
 */
export const highestScope = (granted: readonly string[]): Scope | null =>
  SCOPES.findLast((scope) => granted.includes(scope)) ?? null;

/** Every scope up to `scope`, lowest first: what a grant of it lists. */
export const scopesUpTo = (scope: Scope): Scope[] =>
  SCOPES.filter((known) => scopeReaches(scope, known));

/** Roles by standing: owner > admin > member. */
export const ROLE_RANK: Record<MemberRole, number> = { admin: 1, member: 0, owner: 2 };

/** Whether `role` is at least `needed` (owner > admin > member). */
export const roleReaches = (role: MemberRole, needed: MemberRole) =>
  ROLE_RANK[role] >= ROLE_RANK[needed];

/**
 * The highest scope a person with `role` holds, and so may hand to a key or an app: members
 * write, owners and admins admin. `null` (plugin and system work, which acts for nobody) gets what
 * any member gets.
 */
export const roleCeiling = (role: MemberRole | null): Scope =>
  role !== null && roleReaches(role, "admin") ? "admin" : "write";

export interface ScopeInfo {
  /** What it allows, as the key dialog and the consent page explain it. */
  description: string;
  id: Scope;
  label: string;
}

const SCOPE_INFO: Record<Scope, Omit<ScopeInfo, "id">> = {
  admin: {
    description:
      "Everything Write allows, plus what owners and admins do: connect and disconnect databases and change their connections and access, add tables and columns to a database that allows schema changes, delete objects and fields and change an object's record key, make, reorder and delete views and save views and page layouts for everyone, manage plugins and their secrets, API keys, everyone's connected apps and the team, and rename the workspace (an owner's key or app may also delete it). Owners and admins only.",
    label: "Admin",
  },
  read: {
    description:
      "Read records, their activity and related records, and the schema: objects, fields, views, page layouts, data sources and plugins; run read-only SQL against the workspace's databases, on any table their connections can read.",
    label: "Read",
  },
  write: {
    description:
      "Everything Read allows, plus create, change and delete records and comment on them; change objects and fields; change views and page layouts for yourself; run plugin actions; see and disconnect your own connected apps; leave the workspace.",
    label: "Write",
  },
};

export const scopeInfo = (scope: Scope): ScopeInfo => ({ id: scope, ...SCOPE_INFO[scope] });

/** Every scope, lowest first, as the key dialog, the consent page and the docs list them. */
export const SCOPE_INFOS: readonly ScopeInfo[] = SCOPES.map(scopeInfo);

/** What a new API key gets unless its creator picks otherwise. */
export const DEFAULT_KEY_SCOPE: Scope = "write";

/** Hints on what a call does, for agents (MCP annotations). */
interface AccessHints {
  /** May overwrite or delete existing data. */
  destructive?: true;
  /** Calling again with the same input changes nothing further. */
  idempotent?: true;
  /** Reaches outside the workspace (another host, a model or search provider, an email). */
  openWorld?: true;
}

/** The contract's namespaces: `contract` in `./index` has exactly these. */
export type Namespace =
  | "activity"
  | "agent"
  | "apiKeys"
  | "approvals"
  | "attributes"
  | "connectedApps"
  | "dataSources"
  | "jobs"
  | "layouts"
  | "objects"
  | "plugins"
  | "records"
  | "schema"
  | "sql"
  | "views"
  | "waitlist"
  | "workspace";

/**
 * Reads a write may change: every read of a namespace (`"objects"`), or every call of one read
 * procedure (`"records.get"`, which the contract's test holds to a read).
 */
export type ReadTarget = Namespace | `${Namespace}.${string}`;

/**
 * `read` changes nothing; `write` may. A write names the reads it may change (`invalidates`),
 * which clients read again once it settles, failed or not: a refusal (what it acts on went or
 * changed meanwhile) says the caller's reads are out of date. `leavesWorkspace` marks a write
 * that takes the person out of the workspace, whose reads then go with it.
 *
 * `irreversible` marks a write nothing undoes (deletes, schema changes, credentials, the team and
 * the workspace): the writes to hold for a person's approval when an agent makes them. Record
 * edits and view, layout and plugin changes are undone from the activity log instead. Not
 * `destructive`: deleting a view destroys it, but its undo brings it back.
 */
type AccessKind =
  | { kind: "read" }
  | {
      invalidates: readonly [ReadTarget, ...ReadTarget[]];
      irreversible?: true;
      kind: "write";
      leavesWorkspace?: true;
    };

/**
 * Callable by agents too: people signed in, the copilot, API keys and apps connected over OAuth.
 * `ownerOnly` holds it to the workspace's owners whatever the scope.
 */
export type AgentAccess = AccessHints &
  AccessKind & {
    callers: "agents";
    ownerOnly?: true;
    scope: Scope;
  };

/**
 * People signed in only, because the operation is meaningless or self-escalating for anyone
 * else. `reason` says why, and where in the app a person does it. Any member may call those in a
 * workspace; those outside any (`sessionBase` in `./base`) need only a signed-in person.
 */
export type PeopleAccess = AccessHints &
  AccessKind & {
    callers: "people";
    reason: string;
  };

/**
 * Anyone, signed in or not, outside any workspace (`publicBase` in `./base`): what a visitor to
 * the site does, like joining the waitlist. Not an agent tool, since agents act in a workspace.
 */
export type PublicAccess = AccessHints &
  AccessKind & {
    callers: "anyone";
  };

export type Access = AgentAccess | PeopleAccess | PublicAccess;

/** Whether `access` marks a write nothing undoes (`AccessKind`). */
export const isIrreversible = (access: Access) =>
  access.kind === "write" && access.irreversible === true;

/**
 * `.meta(access({ … }))` declares a procedure's access; `getAccess(procedure)` reads it (undefined
 * when a procedure declares none, which the middleware refuses).
 */
export const [access, getAccess] = defineMeta("access", (incoming: Access) => incoming);
