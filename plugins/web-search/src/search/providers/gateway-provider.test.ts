import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MockLanguageModelV4 } from "ai/test";

import { createGatewayProvider, isGatewayModel } from "./gateway-provider";

const usage = {
  inputTokens: { cacheRead: 0, cacheWrite: 0, noCache: 1, total: 1 },
  outputTokens: { reasoning: 0, text: 1, total: 1 },
};

/** A gateway model whose (provider-executed) search tool returns `results`. */
const searchingModel = (results: { snippet: string; title: string; url: string }[]) =>
  new MockLanguageModelV4({
    doGenerate: () =>
      Promise.resolve({
        content: [
          {
            input: JSON.stringify({ query: "acme" }),
            providerExecuted: true,
            toolCallId: "call-1",
            toolName: "web_search",
            type: "tool-call",
          },
          {
            providerExecuted: true,
            result: { id: "search-1", results },
            toolCallId: "call-1",
            toolName: "web_search",
            type: "tool-result",
          },
          { text: "Here are the results.", type: "text" },
        ],
        finishReason: { raw: "stop", unified: "stop" },
        usage,
        warnings: [],
      }),
    provider: "gateway",
  });

describe("isGatewayModel", () => {
  it("accepts gateway model objects and plain string ids", () => {
    assert.equal(isGatewayModel(searchingModel([])), true);
    assert.equal(isGatewayModel("anthropic/claude-sonnet-4.5"), true);
  });

  it("rejects bring-your-own provider models", () => {
    assert.equal(
      isGatewayModel(new MockLanguageModelV4({ provider: "anthropic.messages" })),
      false,
    );
  });
});

describe("createGatewayProvider", () => {
  it("returns the search tool's results, never generated text", async () => {
    const provider = createGatewayProvider(
      searchingModel([
        { snippet: "Widgets for all", title: "Acme", url: "https://acme.com" },
        { snippet: "", title: "Beta", url: "https://beta.io" },
      ]),
    );
    const results = await provider.search("acme", { limit: 1, signal: AbortSignal.timeout(5000) });
    assert.deepEqual(results, [
      { snippet: "Widgets for all", title: "Acme", url: "https://acme.com" },
    ]);
  });
});
