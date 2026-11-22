import {
  agentMockModelOn,
  FILTER_REQUEST_PREFIX,
  MOCK_MODEL_REPLY,
  mockFilterReply,
} from "@repo/service/agent/availability";
import { eveCallerOf } from "@repo/service/agent/eve-admission";
import { workspaceModel } from "@repo/service/ai/models";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { defineAgent, defineDynamic } from "eve";
import type { MockModelRequest, MockModelResponse } from "eve/evals";

const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

const MOCK_COMMAND_PREFIX = "$ ";
const MOCK_FAN_OUT = /^fan out (?<count>\d+)$/u;
const MOCK_TOOL_CALL = /^call (?<name>[a-z_]+) (?<input>\{.*\})$/u;
const MOCK_CONTEXT_WINDOW_TOKENS = 1_000_000;

const mockReply = ({ lastUserMessage, messages }: MockModelRequest) => {
  const said = lastUserMessage ?? "";
  const last = messages.at(-1);

  if (last?.role === "tool") {
    return { text: `${MOCK_MODEL_REPLY}${last.text}` } satisfies MockModelResponse;
  }

  const count = MOCK_FAN_OUT.exec(said)?.groups?.count;

  if (count !== undefined) {
    const parts = Array.from({ length: Number(count) }, (_, index) => String(index + 1));

    return {
      toolCalls: [{ input: { instructions: "Say which part is yours.", parts }, name: "fan_out" }],
    } satisfies MockModelResponse;
  }

  if (said.startsWith(FILTER_REQUEST_PREFIX)) {
    return { text: mockFilterReply(said) } satisfies MockModelResponse;
  }

  const called = MOCK_TOOL_CALL.exec(said)?.groups;

  if (called?.name !== undefined && called.input !== undefined) {
    return {
      toolCalls: [{ input: jsonObjectSchema.parse(JSON.parse(called.input)), name: called.name }],
    } satisfies MockModelResponse;
  }

  if (said.startsWith(MOCK_COMMAND_PREFIX)) {
    return {
      toolCalls: [{ input: { command: said.slice(MOCK_COMMAND_PREFIX.length) }, name: "bash" }],
    } satisfies MockModelResponse;
  }

  return { text: `${MOCK_MODEL_REPLY}${said}` } satisfies MockModelResponse;
};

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
