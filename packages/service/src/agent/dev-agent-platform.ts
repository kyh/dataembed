/**
 * The agent `next dev` runs AI on with `AGENT_PLATFORM_FAKE=true` (`devAgentOn`): the in-memory
 * platform the tests use, doing no work. A thread's message gets `DEV_AGENT_REPLY` and the message
 * back, so a copilot thread runs end to end, relay and all, without Anthropic. A job (a session
 * whose `kind` metadata is a job's) works until it is cancelled, so Cancel is all that ends one.
 */
import { jobKindSchema } from "@repo/contract/job/job-schema";

import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentEvent } from "../testing/fake-agent-platform";
import { devAgentOn } from "./availability";
import type { AgentPlatform, AgentUserEvent } from "./platform";

export const DEV_AGENT_REPLY = "You said: ";

const END_TURN: FakeAgentEvent = { kind: "idle", stopReason: { kind: "endTurn" } };

const threadAnswer = (event: AgentUserEvent): FakeAgentEvent[] =>
  event.kind === "message"
    ? [{ kind: "agentMessage", text: `${DEV_AGENT_REPLY}${event.text}` }, END_TURN]
    : [];

const createDevAgentPlatform = (): AgentPlatform => {
  const fake = createFakeAgentPlatform();
  const jobs = new Set<string>();
  const interrupted = new Set<string>();
  // A cancel interrupts a job, then tells it to stop: it ends its turn at that message.
  const jobAnswer = (sessionId: string, event: AgentUserEvent): FakeAgentEvent[] => {
    if (event.kind === "interrupt") {
      interrupted.add(sessionId);
      return [];
    }
    if (event.kind !== "message") {
      return [];
    }
    return interrupted.has(sessionId) ? [END_TURN] : [{ kind: "status", status: "running" }];
  };
  fake.respond((sessionId, event) =>
    jobs.has(sessionId) ? jobAnswer(sessionId, event) : threadAnswer(event),
  );
  return {
    ...fake,
    createSession: async (input) => {
      const session = await fake.createSession(input);
      if (jobKindSchema.safeParse(input.metadata?.kind).success) {
        jobs.add(session.id);
      }
      return session;
    },
  };
};

let platform: AgentPlatform | null = null;

/** The in-memory agent, made on first use; null unless `devAgentOn`. */
export const devAgentPlatform = (): AgentPlatform | null => {
  if (!devAgentOn()) {
    return null;
  }
  platform ??= createDevAgentPlatform();
  return platform;
};
