import type { Scope } from "@repo/contract/access";
import { lowerScope, roleCeiling, roleReaches } from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import type { Actor } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { memberRoleSchema } from "@repo/contract/workspace/workspace-schema";

import type { CredentialPrincipal } from "../orpc-context";

interface AgentSessionRef {
  id: string;
  kind: AgentSessionKind;
}

type ActorOf<T extends Actor["type"]> = Actor & { type: T };

/** A person's call. Narrow to an agent with `agentSession !== null`, not with `actor.type`. */
export type WorkspaceContext = {
  workspaceId: string;
  role: MemberRole;
  /** Capped by `role`'s ceiling, so a demoted admin's key loses admin at once. */
  scope: Scope;
  userId: string;
} & (
  | { actor: ActorOf<"api_key" | "oauth" | "user">; agentSession: null }
  | { actor: ActorOf<"agent">; agentSession: AgentSessionRef }
);

/** What MCP serves: never a session. */
export type CredentialWorkspace = WorkspaceContext & {
  actor: ActorOf<"agent" | "api_key" | "oauth">;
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

export const AGENT_ACTOR_NAMES: Record<AgentSessionKind, string> = {
  fill: "AI fill",
  import: "Web search",
  thread: "Copilot",
};

export const sessionWorkspace: (
  person: { id: string; name: string },
  workspaceId: string,
  role: MemberRole,
) => WorkspaceContext = (
  person: { id: string; name: string },
  workspaceId: string,
  role: MemberRole,
) => ({
  actor: { id: person.id, name: person.name, type: "user" },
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
        actor: { id: key.id, name: key.name, type: "api_key" },
        agentSession: null,
        role: key.creatorRole,
        scope: lowerScope(key.scope, roleCeiling(key.creatorRole)),
        userId: key.creatorId,
        workspaceId: key.workspaceId,
      } satisfies CredentialWorkspace;
    }

    case "oauth": {
      const { grant } = principal;

      return {
        actor: { id: grant.consentId, name: grant.name, type: "oauth" },
        agentSession: null,
        role: grant.role,
        scope: lowerScope(grant.scope, roleCeiling(grant.role)),
        userId: grant.userId,
        workspaceId: grant.workspaceId,
      } satisfies CredentialWorkspace;
    }

    case "agent": {
      const ceiling = roleCeiling(principal.role);

      return {
        actor: {
          id: principal.userId,
          name: AGENT_ACTOR_NAMES[principal.sessionKind],
          type: "agent",
        },
        agentSession: { id: principal.agentSessionId, kind: principal.sessionKind },
        role: principal.role,
        scope: principal.scope === undefined ? ceiling : lowerScope(principal.scope, ceiling),
        userId: principal.userId,
        workspaceId: principal.workspaceId,
      } satisfies CredentialWorkspace;
    }

    default: {
      throw principal satisfies never;
    }
  }
};

/** No higher than a member's: plugin code acts for nobody. */
export const pluginWorkspace = (plugin: { id: string; name: string }, starter: WorkspaceContext) =>
  ({
    actor: { id: plugin.id, name: plugin.name, type: "plugin" },
    agentSession: null,
    role: null,
    scope: lowerScope(starter.scope, roleCeiling(null)),
    userId: null,
    workspaceId: starter.workspaceId,
  }) satisfies PluginWorkspace;

/** A better-auth role may be a comma-separated list, or unknown. */
export const strongestRole = (role: string | null | undefined) => {
  let strongest: MemberRole = "member";

  for (const part of (role ?? "").split(",")) {
    const parsed = memberRoleSchema.safeParse(part.trim());

    if (parsed.success && roleReaches(parsed.data, strongest)) {
      strongest = parsed.data;
    }
  }

  return strongest;
};
