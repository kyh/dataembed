/**
 * The agent `next dev` runs AI on with `AGENT_PLATFORM_FAKE=true` (`devAgentOn`): the in-memory
 * platform the tests use, answering each message with `DEV_AGENT_REPLY` and the message, so a
 * copilot thread runs end to end, relay and all, without Anthropic.
 */
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { devAgentOn } from "./availability";
import type { AgentPlatform } from "./platform";

export const DEV_AGENT_REPLY = "You said: ";

let platform: FakeAgentPlatform | null = null;

/** The in-memory agent, made on first use; null unless `devAgentOn`. */
export const devAgentPlatform = (): AgentPlatform | null => {
  if (!devAgentOn()) {
    return null;
  }
  if (platform === null) {
    platform = createFakeAgentPlatform();
    platform.respond((_sessionId, event) =>
      event.kind === "message"
        ? [
            { kind: "agentMessage", text: `${DEV_AGENT_REPLY}${event.text}` },
            { kind: "idle", stopReason: { kind: "endTurn" } },
          ]
        : [],
    );
  }
  return platform;
};
