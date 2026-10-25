import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AISDKError, APICallError, createGateway, generateText } from "ai";

import { MODEL_ERROR_MESSAGES, describeModelError } from "./model-error";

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

describe("describeModelError", () => {
  it("sends a rejected AI Gateway key to whoever runs the deployment", async () => {
    const model = createGateway({ apiKey: "deployment-key", fetch: unauthorized })("openai/gpt-5");
    const error = await rejectionOf(generateText({ model, prompt: "x" }));
    const message = describeModelError(error, "text");
    assert.equal(message, MODEL_ERROR_MESSAGES.rejectedGatewayKey);
    assert.match(message, /AI_GATEWAY_API_KEY/u);
  });

  it("reads the production form of the gateway's rejection, and only that one", () => {
    const unauthenticated = new AISDKError({
      message:
        "Unauthenticated. Configure AI_GATEWAY_API_KEY or use a provider module. Learn more: https://ai-sdk.dev/unauthenticated-ai-gateway",
      name: "GatewayError",
    });
    assert.equal(
      describeModelError(unauthenticated, "text"),
      MODEL_ERROR_MESSAGES.rejectedGatewayKey,
    );
    const notFound = new AISDKError({ message: "Model not found", name: "GatewayError" });
    assert.equal(describeModelError(notFound, "text"), MODEL_ERROR_MESSAGES.failed);
  });

  it("keeps a workspace key's rejection pointing at Settings", () => {
    const rejected = new APICallError({
      isRetryable: false,
      message: "invalid x-api-key",
      requestBodyValues: {},
      statusCode: 401,
      url: "https://api.anthropic.com/v1/messages",
    });
    assert.equal(describeModelError(rejected, "text"), MODEL_ERROR_MESSAGES.rejectedKey);
  });
});
