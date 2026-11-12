import { agentMockModelOn, MOCK_MODEL_REPLY } from "@repo/service/agent/availability";
import { eveCallerOf } from "@repo/service/agent/eve-admission";
import { defineAgent, defineDynamic } from "eve";

/** A thread idle this long goes on in a new eve session, its messages carried over. */
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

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
      return mockModel(({ lastUserMessage }) => `${MOCK_MODEL_REPLY}${lastUserMessage ?? ""}`);
    }
    return eveCallerOf(ctx.session.auth.current).model;
  }),
});
