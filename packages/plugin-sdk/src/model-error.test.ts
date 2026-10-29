import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AISDKError,
  APICallError,
  LoadAPIKeyError,
  NoObjectGeneratedError,
  NoSuchModelError,
  RetryError,
  createGateway,
  generateText,
} from "ai";

import type { ModelError } from "./model-error";
import { MODEL_ERROR_MESSAGES, classifyModelError, describeModelError } from "./model-error";

/** The AI Gateway's answer to a deployment key it doesn't accept. */
const unauthorized: typeof fetch = () =>
  Promise.resolve(
    Response.json(
      { error: { message: "Invalid API key", type: "authentication_error" } },
      { status: 401 },
    ),
  );

/** The error `work` rejects with. */
const rejectionOf = async (work: Promise<object>): Promise<Error> => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  return assert.fail("the call should have been rejected");
};

/** How the error `work` rejects with is classified. */
const classifiedRejection = async (work: Promise<object>): Promise<ModelError> =>
  classifyModelError(await rejectionOf(work));

const LEAKY_TEXT = "Incorrect API key provided: sk-proj-****WXYZ.";

const apiCallError = (statusCode: number) =>
  new APICallError({
    isRetryable: false,
    message: LEAKY_TEXT,
    requestBodyValues: {},
    statusCode,
    url: "https://api.openai.com/v1/responses",
  });

const kindOf = (cause: unknown) => classifyModelError(cause).kind;

describe("classifyModelError", () => {
  it("tells a rejected AI Gateway key from a workspace key", async () => {
    const model = createGateway({ apiKey: "deployment-key", fetch: unauthorized })("openai/gpt-5");
    const gateway = await classifiedRejection(generateText({ model, prompt: "x" }));
    assert.equal(gateway.kind, "rejectedGatewayKey");
    assert.ok(gateway.model);
    assert.equal(kindOf(apiCallError(401)), "rejectedKey");
    assert.equal(kindOf(apiCallError(403)), "rejectedKey");
  });

  it("reads the production form of the gateway's rejection, and only that one", () => {
    const unauthenticated = new AISDKError({
      message: "Unauthenticated. Configure AI_GATEWAY_API_KEY or use a provider module.",
      name: "GatewayError",
    });
    assert.equal(kindOf(unauthenticated), "rejectedGatewayKey");
    assert.equal(kindOf(new AISDKError({ message: "Oops", name: "GatewayError" })), "failed");
  });

  it("reads the status of the last attempt of a retried call", () => {
    const retried = new RetryError({
      errors: [apiCallError(500), apiCallError(429)],
      message: "Failed after 2 attempts.",
      reason: "maxRetriesExceeded",
    });
    assert.deepEqual(classifyModelError(retried), {
      kind: "rateLimited",
      message: LEAKY_TEXT,
      model: true,
      status: 429,
    });
  });

  it("names timeouts, missing keys and models, and unreachable providers", () => {
    assert.equal(kindOf(apiCallError(504)), "timedOut");
    assert.equal(kindOf(new DOMException("The operation timed out.", "TimeoutError")), "timedOut");
    assert.equal(kindOf(new LoadAPIKeyError({ message: "No key" })), "noKey");
    assert.equal(
      kindOf(new NoSuchModelError({ modelId: "gpt-0", modelType: "languageModel" })),
      "modelNotFound",
    );
    assert.equal(kindOf(apiCallError(404)), "modelNotFound");
    const refused = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    assert.equal(kindOf(refused), "unreachable");
  });

  it("names an answer that didn't fit the output asked for", () => {
    const unfit = new NoObjectGeneratedError({
      finishReason: "stop",
      response: { id: "r", modelId: "m", timestamp: new Date() },
      usage: {
        inputTokenDetails: {
          cacheReadTokens: undefined,
          cacheWriteTokens: undefined,
          noCacheTokens: undefined,
        },
        inputTokens: 1,
        outputTokenDetails: { reasoningTokens: undefined, textTokens: undefined },
        outputTokens: 1,
        totalTokens: 2,
      },
    });
    assert.equal(kindOf(unfit), "format");
  });

  it("keeps any other status, and marks errors that didn't come from a model call", () => {
    assert.deepEqual(classifyModelError(apiCallError(500)), {
      kind: "failed",
      message: LEAKY_TEXT,
      model: true,
      status: 500,
    });
    const search = Object.assign(new Error("Exa answered 429"), { status: 429 });
    assert.deepEqual(classifyModelError(search), {
      kind: "rateLimited",
      message: "Exa answered 429",
      model: false,
      status: 429,
    });
    assert.deepEqual(classifyModelError("boom"), {
      kind: "failed",
      message: "",
      model: false,
      status: undefined,
    });
  });
});

describe("describeModelError", () => {
  it("words each kind of failure without the provider's text", async () => {
    const model = createGateway({ apiKey: "deployment-key", fetch: unauthorized })("openai/gpt-5");
    const gateway = await rejectionOf(generateText({ model, prompt: "x" }));
    assert.equal(describeModelError(gateway), MODEL_ERROR_MESSAGES.rejectedGatewayKey);
    assert.match(MODEL_ERROR_MESSAGES.rejectedGatewayKey, /AI_GATEWAY_API_KEY/u);
    assert.equal(describeModelError(apiCallError(401)), MODEL_ERROR_MESSAGES.rejectedKey);
    assert.equal(describeModelError(apiCallError(429)), MODEL_ERROR_MESSAGES.rateLimited);
    assert.equal(describeModelError(apiCallError(504)), MODEL_ERROR_MESSAGES.timedOut);
    for (const cause of [apiCallError(400), new Error(LEAKY_TEXT), "boom"]) {
      assert.equal(describeModelError(cause), MODEL_ERROR_MESSAGES.failed, String(cause));
    }
  });

  it("names the status of the provider's own server error", () => {
    assert.equal(
      describeModelError(apiCallError(503)),
      "The model provider had an error (HTTP 503). Try again later.",
    );
  });
});
