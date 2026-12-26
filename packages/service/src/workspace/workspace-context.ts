import type { CredentialKind, Scope } from "@repo/contract/access";
import { lowerScope, roleCeiling } from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import type { Actor } from "@repo/contract/value/value-schema";

import type { CredentialPrincipal } from "../orpc-context.ts";

interface AgentSessionRef {
  id: string;
  kind: AgentSessionKind;
}

type ActorOf<T extends Actor["kind"]> = Actor & { kind: T };

/** A person's call. Narrow to an agent with `agentSession !== null`, not with `actor.kind`. */
export type WorkspaceContext = {
  workspaceId: string;
  role: MemberRole;
  /** Capped by `role`'s ceiling, so a demoted admin's key loses admin at once. */
  scope: Scope;
  userId: string;
} & (
  | { actor: ActorOf<"api_key" | "connected_app" | "user">; agentSession: null }
  | { actor: ActorOf<"agent_session">; agentSession: AgentSessionRef }
);

/** What MCP serves: never a session. */
export type CredentialWorkspace = WorkspaceContext & {
  actor: ActorOf<CredentialKind>;
};

export interface PluginWorkspace {
  actor: ActorOf<"plugin">;
  agentSession: null;
  workspaceId: string;
  role: null;
  scope: Scope;
  userId: null;
}

export type ActingContext = WorkspaceContext | PluginWorkspace;

/** Someone with no account in the public demo: nobody to act for, so it reaches no write. */
export interface VisitorWorkspace {
  actor: null;
  agentSession: null;
  role: "visitor";
  scope: "read";
  userId: null;
  workspaceId: string;
}

/** Whoever a read answers. */
export type ReadingContext = ActingContext | VisitorWorkspace;

/** Whoever has the workspace's pages open. */
export type OpenedWorkspace = WorkspaceContext | VisitorWorkspace;

export const visitorWorkspace = (workspaceId: string) =>
  ({
    actor: null,
    agentSession: null,
    role: "visitor",
    scope: "read",
    userId: null,
    workspaceId,
  }) satisfies VisitorWorkspace;

/**
 * Setup nobody asked for by name, a demo's: written for everyone with no activity of its own.
 * Nothing would undo it, so a layer everyone already has is kept, never replaced.
 */
export interface SetupWorkspace {
  actor: null;
  agentSession: null;
  userId: null;
  workspaceId: string;
}

/** Who a change to the workspace's config is made for. */
export type ConfigWriter = WorkspaceContext | SetupWorkspace;

export const setupWorkspace = (workspaceId: string) =>
  ({ actor: null, agentSession: null, userId: null, workspaceId }) satisfies SetupWorkspace;

export const AGENT_ACTOR_NAMES: Record<AgentSessionKind, string> = {
  automation: "Automation",
  fill: "AI fill",
  find_records: "Web search",
  thread: "Copilot",
};

export const sessionWorkspace: (
  person: { id: string; name: string },
  workspaceId: string,
  role: MemberRole,
) => WorkspaceContext = (person, workspaceId, role) => ({
  actor: { id: person.id, name: person.name, kind: "user" },
  agentSession: null,
  role,
  scope: roleCeiling(role),
  userId: person.id,
  workspaceId,
});

export const credentialWorkspace = (principal: CredentialPrincipal) => {
  switch (principal.kind) {
    case "api_key": {
      const { key } = principal;

      return {
        actor: { id: key.id, name: key.name, kind: "api_key" },
        agentSession: null,
        role: key.creatorRole,
        scope: lowerScope(key.scope, roleCeiling(key.creatorRole)),
        userId: key.creatorId,
        workspaceId: key.workspaceId,
      } satisfies CredentialWorkspace;
    }

    case "connected_app": {
      const { grant } = principal;

      return {
        actor: { id: grant.connectedAppId, name: grant.name, kind: "connected_app" },
        agentSession: null,
        role: grant.role,
        scope: lowerScope(grant.scope, roleCeiling(grant.role)),
        userId: grant.userId,
        workspaceId: grant.workspaceId,
      } satisfies CredentialWorkspace;
    }

    case "agent_session": {
      const ceiling = roleCeiling(principal.role);

      return {
        actor: {
          id: principal.userId,
          name: AGENT_ACTOR_NAMES[principal.sessionKind],
          kind: "agent_session",
        },
        agentSession: { id: principal.agentSessionId, kind: principal.sessionKind },
        role: principal.role,
        scope: principal.scope === null ? ceiling : lowerScope(principal.scope, ceiling),
        userId: principal.userId,
        workspaceId: principal.workspaceId,
      } satisfies CredentialWorkspace;
    }

    default: {
      const exhaustive: never = principal;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** No higher than a member's: plugin code acts for nobody. */
export const pluginWorkspace = (plugin: { id: string; name: string }, starter: WorkspaceContext) =>
  ({
    actor: { id: plugin.id, name: plugin.name, kind: "plugin" },
    agentSession: null,
    role: null,
    scope: lowerScope(starter.scope, roleCeiling(null)),
    userId: null,
    workspaceId: starter.workspaceId,
  }) satisfies PluginWorkspace;
