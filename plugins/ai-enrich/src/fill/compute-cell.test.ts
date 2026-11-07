import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import { APICallError, RetryError } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";
import { makeAttribute, makeObject } from "@repo/plugin-sdk/testing";

import { aiConfigSchema } from "../config";
import { makeContext } from "../testing/context";
import { makeAiAttribute } from "../testing/fixtures";
import { jsonModel } from "../testing/model";
import type { FillScope } from "./compute-cell";
import { computeCell } from "./compute-cell";

const name = makeAttribute({ label: "Name", slug: "name" });
const website = makeAttribute({ label: "Website", slug: "website", type: "url" });
const verdictPlugin = {
  grounding: "web",
  outputType: "verdict",
  prompt: "Does {{name}} sell to banks?",
};
const sellsToBanks = makeAiAttribute("sells_to_banks", verdictPlugin);
const record: RecordRow = {
  cells: {},
  id: "42",
  values: { [name.id]: "Acme", [website.id]: "acme.com" },
};

/** A model answering every call with `answer` as JSON, recording the prompts it saw. */
const answeringModel = (answer: JsonObject, prompts: string[]) =>
  jsonModel((prompt) => {
    prompts.push(prompt);
    return Promise.resolve(answer);
  });

/** A provider's HTTP error, with the provider's own body text (which can echo request details). */
const apiCallError = (statusCode: number, isRetryable: boolean) =>
  new APICallError({
    isRetryable,
    message: "invalid x-api-key",
    requestBodyValues: {},
    responseBody: '{"error":{"message":"invalid x-api-key"}}',
    statusCode,
    url: "https://api.anthropic.com/v1/messages",
  });

const scopeWith = (model: MockLanguageModelV4, ctx = makeContext()): FillScope => ({
  attributes: [name, website, sellsToBanks],
  ctx,
  model,
  modelId: "anthropic/claude-sonnet-4.5",
  object: makeObject({ labelAttributeId: name.id }),
});

/** The cell an AI field of `outputType` gets when the model answers `value`. */
const answerCell = (outputType: string, value: JsonValue) => {
  const model = answeringModel({ evidence: null, reasoning: "From the site.", value }, []);
  return computeCell(scopeWith(model), {
    attribute: sellsToBanks,
    config: aiConfigSchema.parse({ outputType, prompt: "Find it" }),
    record,
  });
};

describe("computeCell", () => {
  it("renders the prompt, reads the website and records provenance", async () => {
    const prompts: string[] = [];
    const fetched: string[] = [];
    const ctx = makeContext({
      web: {
        fetchPage: (url) => {
          fetched.push(url);
          return Promise.resolve({ text: "Acme serves the largest banks.", title: "Acme", url });
        },
      },
    });
    const model = answeringModel(
      {
        evidence: "Acme serves the largest banks.",
        reasoning: "The site says so.",
        value: "match",
      },
      prompts,
    );
    const write = await computeCell(scopeWith(model, ctx), {
      attribute: sellsToBanks,
      config: aiConfigSchema.parse(verdictPlugin),
      record,
    });

    assert.deepEqual(fetched, ["https://acme.com/"]);
    assert.match(prompts[0] ?? "", /Does Acme sell to banks\?/u);
    assert.match(prompts[0] ?? "", /Acme serves the largest banks/u);
    assert.deepEqual(write, {
      attributeId: sellsToBanks.id,
      error: null,
      provenance: {
        actor: { id: "user-1", name: "Ada", type: "user" },
        evidence: "Acme serves the largest banks.",
        model: "anthropic/claude-sonnet-4.5",
        reasoning: "The site says so.",
        sources: [{ title: "Acme", url: "https://acme.com/" }],
      },
      recordId: "42",
      status: "done",
      value: "match",
    });
  });

  it("marks the cell failed with a safe message, keeping the old value and the raw error out", async () => {
    const cases: { error: Error; expected: string }[] = [
      { error: apiCallError(401, false), expected: MODEL_ERROR_MESSAGES.rejectedKey },
      { error: apiCallError(403, false), expected: MODEL_ERROR_MESSAGES.rejectedKey },
      { error: apiCallError(429, false), expected: MODEL_ERROR_MESSAGES.rateLimited },
      // What generateText throws once its retries of a retryable 429 run out.
      {
        error: new RetryError({
          errors: [apiCallError(429, true), apiCallError(429, true)],
          message: "Failed after 2 attempts. Last error: invalid x-api-key",
          reason: "maxRetriesExceeded",
        }),
        expected: MODEL_ERROR_MESSAGES.rateLimited,
      },
      { error: apiCallError(504, false), expected: MODEL_ERROR_MESSAGES.timedOut },
      {
        error: new DOMException("The operation timed out.", "TimeoutError"),
        expected: MODEL_ERROR_MESSAGES.timedOut,
      },
      { error: new Error("invalid x-api-key"), expected: MODEL_ERROR_MESSAGES.failed },
    ];
    const warn = mock.method(console, "warn", () => null);
    try {
      for (const { error, expected } of cases) {
        const model = new MockLanguageModelV4({ doGenerate: () => Promise.reject(error) });
        const write = await computeCell(scopeWith(model), {
          attribute: sellsToBanks,
          config: aiConfigSchema.parse({ ...verdictPlugin, grounding: "none" }),
          record,
        });
        assert.equal(write.status, "failed");
        assert.equal(write.error, expected);
        assert.doesNotMatch(write.error ?? "", /x-api-key/u);
        assert.equal("value" in write, false);
      }
      // The raw error is logged server-side, with the plugin id.
      assert.equal(warn.mock.callCount(), cases.length);
      assert.match(String(warn.mock.calls[0]?.arguments[0]), /\[plugin:ai-enrich\]/u);
      assert.equal(warn.mock.calls.at(-1)?.arguments[1], cases.at(-1)?.error);
    } finally {
      warn.mock.restore();
    }
  });

  it("explains answers that don't fit the output type", async () => {
    const model = answeringModel({ evidence: null, reasoning: "Unsure", value: "maybe" }, []);
    const write = await computeCell(scopeWith(model), {
      attribute: sellsToBanks,
      config: aiConfigSchema.parse({ ...verdictPlugin, grounding: "none" }),
      record,
    });
    assert.equal(write.status, "failed");
    assert.match(write.error ?? "", /didn't fit the verdict format/u);
  });

  it("fails a date or URL answer that doesn't read as one, so the old value stays", async () => {
    for (const [outputType, answer] of [
      ["date", "April 2019"],
      ["date", "2019"],
      ["date", "2023-02-29"],
      ["url", "n/a"],
      ["url", "ftp://acme.com"],
    ] as const) {
      const write = await answerCell(outputType, answer);
      assert.equal(write.status, "failed", answer);
      assert.match(write.error ?? "", new RegExp(`didn't fit the ${outputType} format`, "u"));
      assert.equal("value" in write, false, answer);
    }
  });

  it("stores a null or blank answer as done: the model found nothing", async () => {
    for (const [outputType, answer] of [
      ["date", null],
      ["date", "  "],
      ["url", null],
      ["url", ""],
      ["text", null],
    ] as const) {
      const write = await answerCell(outputType, answer);
      assert.equal(write.status, "done", `${outputType}: ${answer}`);
      assert.equal(write.error, null);
      assert.equal(write.value, null);
    }
  });
});
