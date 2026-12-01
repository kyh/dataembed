import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";

import { saveEveFact } from "../agent/eve-agent.ts";
import type { AgentPlatform } from "../agent/platform.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import type { AgentRequestPrincipal } from "../orpc-context.ts";
import { createFakeAgentPlatform } from "./fake-agent-platform.ts";

/**
 * Starts an agent session of `kind` acting for `userId`, as its row; returns its id. A job keeps
 * admin, so it acts with its person's role's ceiling, as a thread does.
 */
export const createAgentSession = async (
  workspaceId: string,
  userId: string,
  kind: AgentSessionKind = "thread",
) => {
  const [row] = await db
    .insert(agentSessions)
    .values({
      budgetCents: 100,
      kind,
      scope: kind === "thread" ? null : "admin",
      title: "Test session",
      userId,
      workspaceId,
    })
    .returning({ id: agentSessions.id });

  if (!row) {
    throw new Error("The agent session wasn't created.");
  }

  return row.id;
};

export const agentSessionRow = async (id: string) => {
  const row = await db.query.agentSessions.findFirst({ where: { id } });

  return row ?? null;
};

const deferredRuntime = (platform: AgentPlatform) => {
  const queued: (() => Promise<void>)[] = [];

  const runtime: AgentRuntime = {
    background: (task) => {
      queued.push(task);
    },
    platform,
  };

  const afterResponse = async () => {
    await Promise.all(
      queued.splice(0).map(async (task) => {
        await task();
      }),
    );
  };

  return { afterResponse, runtime };
};

/** A fake eve whose hooks record each fact as the agent's do, with the deferred runtime's work. */
export const fakeEveRuntime = () => {
  const platform = createFakeAgentPlatform();
  const deferred = deferredRuntime(platform);
  platform.onFact(async (fact) => {
    await saveEveFact(fact, deferred.runtime);
  });

  return { ...deferred, platform };
};

/** The copilot as a request carries it: a live session for `userId`, checked with `role`. */
export const agentPrincipal = async (workspaceId: string, userId: string, role: MemberRole) =>
  ({
    agentSessionId: await createAgentSession(workspaceId, userId),
    kind: "agent_session",
    role,
    scope: null,
    sessionKind: "thread",
    userId,
    workspaceId,
  }) satisfies AgentRequestPrincipal;
