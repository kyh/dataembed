import type { AgentSessionKind, AgentSessionPrincipal } from "@repo/contract/agent/agent-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";

import { recordEveFact } from "../agent/eve-agent";
import type { AgentPlatform } from "../agent/platform";
import type { AgentRuntime } from "../agent/runtime";
import type { AgentRequestPrincipal } from "../orpc-context";
import { createFakeAgentPlatform } from "./fake-agent-platform";

/** Starts an agent session of `kind` acting for `userId`, as its row; returns its id. */
export const createAgentSession = async (
  organizationId: string,
  userId: string,
  kind: AgentSessionKind = "thread",
) => {
  const principal: AgentSessionPrincipal = { kind: "person", userId };
  const [row] = await db
    .insert(agentSession)
    .values({
      budgetCents: 100,
      context: "",
      kind,
      organizationId,
      principal,
      title: "Test session",
      userId,
    })
    .returning({ id: agentSession.id });
  if (!row) {
    throw new Error("The agent session wasn't created.");
  }
  return row.id;
};

export const agentSessionRow = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  return row ?? null;
};

/** Holds what a call leaves for after its response until the test runs it with `afterResponse`. */
export const deferredRuntime = (platform: AgentPlatform) => {
  const queued: (() => Promise<void>)[] = [];
  const runtime: AgentRuntime = {
    background: (task) => {
      queued.push(task);
    },
    platform,
  };
  const afterResponse = async () => {
    await Promise.all(queued.splice(0).map((task) => task()));
  };
  return { afterResponse, runtime };
};

/** A fake eve whose hooks record each fact as the agent's do, with the deferred runtime's work. */
export const fakeEveRuntime = () => {
  const platform = createFakeAgentPlatform();
  const deferred = deferredRuntime(platform);
  platform.onFact((fact) => recordEveFact(fact, deferred.runtime));
  return { ...deferred, platform };
};

/** The copilot as a request carries it: a live session for `userId`, checked with `role`. */
export const agentPrincipal = async (
  organizationId: string,
  userId: string,
  role: MemberRole,
): Promise<AgentRequestPrincipal> => ({
  agentSessionId: await createAgentSession(organizationId, userId),
  kind: "agent",
  organizationId,
  role,
  sessionKind: "thread",
  userId,
});
