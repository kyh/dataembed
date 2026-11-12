import { agentMockModelOn, MOCK_MODEL_REPLY } from "@repo/service/agent/availability";
import { eveCallerOf } from "@repo/service/agent/eve-admission";
import { defineAgent, defineDynamic } from "eve";
import type { MockModelRequest, MockModelResponse } from "eve/evals";

/** A thread idle this long goes on in a new eve session, its messages carried over. */
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

const MOCK_COMMAND_PREFIX = "$ ";
/** Not in the gateway's catalog, so its window is given: eve's own mock reports a million. */
const MOCK_CONTEXT_WINDOW_TOKENS = 1_000_000;

/** Echoes each message; one starting `$ ` runs the rest in the sandbox and answers its output. */
const mockReply = ({ lastUserMessage, messages }: MockModelRequest): MockModelResponse => {
  const said = lastUserMessage ?? "";
  const last = messages.at(-1);
  if (last?.role === "tool") {
    return { text: `${MOCK_MODEL_REPLY}${last.text}` };
  }
  if (said.startsWith(MOCK_COMMAND_PREFIX)) {
    return {
      toolCalls: [{ input: { command: said.slice(MOCK_COMMAND_PREFIX.length) }, name: "bash" }],
    };
  }
  return { text: `${MOCK_MODEL_REPLY}${said}` };
};

// Who the agent acts for, where and on which model come only from the app's token
// (`channels/eve.ts`), never from the conversation. The current caller, not the initiator: a
// model the workspace changes applies from its next message. The host sets each session's budget
// (`hooks/budget.ts`), so eve's own usage limit is off.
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
    return eveCallerOf(ctx.session.auth.current).model;
  }),
});
