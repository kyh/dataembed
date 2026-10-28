import { MockLanguageModelV4 } from "ai/test";

import type { JsonValue } from "@repo/contract/crm/value-schema";

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

/** A model that answers every call with what `answer` returns for its prompt (serialized), as JSON. */
export const jsonModel = (answer: (prompt: string) => Promise<JsonValue>) =>
  new MockLanguageModelV4({
    doGenerate: async (options) => {
      const value = await answer(JSON.stringify(options.prompt));
      return {
        content: [{ text: JSON.stringify(value), type: "text" }],
        finishReason: { raw: "stop", unified: "stop" },
        usage,
        warnings: [],
      };
    },
  });
