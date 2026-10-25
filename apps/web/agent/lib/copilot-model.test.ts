import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { contextWindowFor } from "./copilot-model";

describe("contextWindowFor", () => {
  test("Claude models have 200k tokens", () => {
    assert.equal(contextWindowFor("anthropic", "claude-sonnet-4-5"), 200_000);
    assert.equal(contextWindowFor("anthropic", "claude-3-5-haiku-20241022"), 200_000);
    assert.equal(contextWindowFor("anthropic", " Claude-Opus-4-1 "), 200_000);
  });

  test("recent OpenAI models have 128k", () => {
    for (const id of [
      "gpt-4o",
      "gpt-4o-mini",
      "gpt-4.1",
      "gpt-4.1-nano",
      "gpt-4-turbo",
      "gpt-4-turbo-2024-04-09",
      "gpt-5",
      "gpt-5-mini",
      "o1",
      "o3-mini",
      "o4-mini",
    ]) {
      assert.equal(contextWindowFor("openai", id), 128_000, id);
    }
  });

  test("small OpenAI models get their own, smaller windows", () => {
    assert.equal(contextWindowFor("openai", "gpt-4"), 8192);
    assert.equal(contextWindowFor("openai", "gpt-4-0613"), 8192);
    assert.equal(contextWindowFor("openai", "gpt-3.5-turbo"), 16_385);
    assert.equal(contextWindowFor("openai", "gpt-3.5-turbo-0125"), 16_385);
  });

  test("an id the table doesn't know gets 32k", () => {
    assert.equal(contextWindowFor("openai", "gpt-4-32k"), 32_000);
    assert.equal(contextWindowFor("openai", "my-fine-tune"), 32_000);
    assert.equal(contextWindowFor("anthropic", "some-future-model"), 32_000);
    // A Claude id under the OpenAI provider isn't a Claude model there.
    assert.equal(contextWindowFor("openai", "claude-sonnet-4-5"), 32_000);
  });
});
