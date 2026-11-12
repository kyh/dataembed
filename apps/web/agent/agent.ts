import { agentMockModelOn, MOCK_MODEL_REPLY } from "@repo/service/agent/availability";
import { eveCallerOf } from "@repo/service/agent/eve-admission";
import { workspaceModel } from "@repo/service/agent/models";
import { defineAgent, defineDynamic } from "eve";
import type { MockModelRequest, MockModelResponse } from "eve/evals";

/** A thread idle this long goes on in a new eve session, its messages carried over. */
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

const MOCK_COMMAND_PREFIX = "$ ";
const MOCK_FAN_OUT = /^fan out (?<count>\d+)$/u;
/** Not in the gateway's catalog, so its window is given: eve's own mock reports a million. */
const MOCK_CONTEXT_WINDOW_TOKENS = 1_000_000;

/**
 * Echoes each message, and answers a tool's result as said. `$ <command>` runs the command in the
 * sandbox; `fan out <n>` runs n parts at once.
 */
const mockReply = ({ lastUserMessage, messages }: MockModelRequest): MockModelResponse => {
  const said = lastUserMessage ?? "";
  const last = messages.at(-1);
  if (last?.role === "tool") {
    return { text: `${MOCK_MODEL_REPLY}${last.text}` };
  }
  const count = MOCK_FAN_OUT.exec(said)?.groups?.count;
  if (count !== undefined) {
    const parts = Array.from({ length: Number(count) }, (_, index) => String(index + 1));
    return {
      toolCalls: [{ input: { instructions: "Say which part is yours.", parts }, name: "fan_out" }],
    };
  }
  if (said.startsWith(MOCK_COMMAND_PREFIX)) {
    return {
      toolCalls: [{ input: { command: said.slice(MOCK_COMMAND_PREFIX.length) }, name: "bash" }],
    };
  }
  return { text: `${MOCK_MODEL_REPLY}${said}` };
};

// Who the agent acts for and where come only from the app's token (`channels/eve.ts`), never from
// the conversation; the model is the workspace's, read on every call, so a change applies from the
// next step. The host sets each session's budget (`hooks/budget.ts`), so eve's own usage limit is
// off.
export default defineAgent({
  defaultTools: false,
  limits: { sessionTimeoutMs: SESSION_IDLE_MS, sessionUsage: false },
  model: defineDynamic(async (ctx) => {
    if (agentMockModelOn()) {
      const { mockModel } = await import("eve/evals");
      return {
        model: mockModel(mockReply),
        modelContextWindowTokens: MOCK_CONTEXT_WINDOW_TOKENS,
      };
    }
    return workspaceModel(eveCallerOf(ctx.session.auth.current).organizationId);
  }),
});
