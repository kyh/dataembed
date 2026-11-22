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
  organizationId: string;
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
  organizationId: string;
  role: null;
  scope: Scope;
  userId: null;
}

export type ActingContext = WorkspaceContext | PluginWorkspace;

export const AGENT_ACTOR_NAMES: Record<AgentSessionKind, string> = {
  automation: "Automation",
  fill: "AI fill",
  filter: "Ask AI",
  import: "Web search",
  sql: "SQL console AI",
  thread: "Copilot",
};

export const sessionWorkspace: (
  person: { id: string; name: string },
  organizationId: string,
  role: MemberRole,
) => WorkspaceContext = (
  person: { id: string; name: string },
  organizationId: string,
  role: MemberRole,
) => ({
  actor: { id: person.id, name: person.name, type: "user" },
  agentSession: null,
  organizationId,
  role,
  scope: roleCeiling(role),
  userId: person.id,
});

export const credentialWorkspace = (principal: CredentialPrincipal) => {
  switch (principal.kind) {
    case "api_key": {
      const { key } = principal;

      return {
        actor: { id: key.id, name: key.name, type: "api_key" },
        agentSession: null,
        organizationId: key.organizationId,
        role: key.creatorRole,
        scope: lowerScope(key.scope, roleCeiling(key.creatorRole)),
        userId: key.creatorId,
      } satisfies CredentialWorkspace;
    }

    case "oauth": {
      const { grant } = principal;

      return {
        actor: { id: grant.consentId, name: grant.name, type: "oauth" },
        agentSession: null,
        organizationId: grant.organizationId,
        role: grant.role,
        scope: lowerScope(grant.scope, roleCeiling(grant.role)),
        userId: grant.userId,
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
        organizationId: principal.organizationId,
        role: principal.role,
        scope: principal.scope === undefined ? ceiling : lowerScope(principal.scope, ceiling),
        userId: principal.userId,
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
    organizationId: starter.organizationId,
    role: null,
    scope: lowerScope(starter.scope, roleCeiling(null)),
    userId: null,
  }) satisfies PluginWorkspace;

/** A better-auth role may be a comma-separated list, or unknown: a member, better-auth's default. */
export const strongestRole = (role: string | null | undefined) => {
  let strongest: MemberRole | null = null;

  for (const part of (role ?? "").split(",")) {
    const parsed = memberRoleSchema.safeParse(part.trim());

    if (parsed.success && (strongest === null || roleReaches(parsed.data, strongest))) {
      strongest = parsed.data;
    }
  }

  return strongest ?? "member";
};
