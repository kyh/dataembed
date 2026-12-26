import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { gateway, generateText, tool, wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import { visitorLimits } from "./visitor-model.ts";

test("a visitor's call offers no tool of the vendor's and writes a bounded answer", async () => {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ text: "Hi", type: "text" }],
      finishReason: { raw: "stop", unified: "stop" },
      usage: {
        inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
        outputTokens: { reasoning: 0, text: 1, total: 1 },
      },
      warnings: [],
    },
  });

  await generateText({
    maxOutputTokens: 64_000,
    model: wrapLanguageModel({ middleware: visitorLimits, model }),
    prompt: "Hi",
    tools: {
      records_list: tool({ execute: () => "none", inputSchema: z.object({}) }),
      web_search: gateway.tools.parallelSearch(),
    },
  });

  const [sent] = model.doGenerateCalls;
  assert.deepEqual(
    sent?.tools?.map(({ name }) => name),
    ["records_list"],
  );
  assert.equal(sent?.maxOutputTokens, 8000);
});
