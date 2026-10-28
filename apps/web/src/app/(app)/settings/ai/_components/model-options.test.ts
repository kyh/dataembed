import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { aiProviderSchema } from "@repo/contract/ai/ai-schema";

import { MODEL_SUGGESTIONS, modelFitsProvider } from "./model-options";

describe("modelFitsProvider", () => {
  test("wants vendor/model ids for the gateway and native ids for own keys", () => {
    assert.equal(modelFitsProvider("gateway", "anthropic/claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("gateway", "claude-sonnet-5"), false);
    assert.equal(modelFitsProvider("anthropic", "claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("anthropic", "anthropic/claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("openai", "anthropic/claude-sonnet-5"), false);
    assert.equal(modelFitsProvider("openai", " "), false);
  });

  test("refuses what the server refuses: a nested path, or a vendor prefix alone", () => {
    assert.equal(modelFitsProvider("anthropic", "anthropic/a/b"), false);
    assert.equal(modelFitsProvider("anthropic", "anthropic/"), false);
    assert.equal(modelFitsProvider("openai", "gpt/5"), false);
    assert.equal(modelFitsProvider("gateway", "anthropic/a/b"), false);
  });

  test("suggests only ids that fit their provider", () => {
    for (const provider of aiProviderSchema.options) {
      for (const model of MODEL_SUGGESTIONS[provider]) {
        assert.ok(modelFitsProvider(provider, model), `${provider}: ${model}`);
      }
    }
  });
});
