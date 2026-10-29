import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AISDKError, APICallError, createGateway, generateText } from "ai";

import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";

import { createExaProvider } from "../search/providers/exa-provider";
import { createGatewayProvider } from "../search/providers/gateway-provider";
import { SearchHttpError } from "../search/providers/http";
import {
  GATEWAY_SEARCH_REJECTED,
  UNEXPECTED_FAILURE,
  describeCandidateError,
  describeProviderError,
} from "./safe-error";

const exa = createExaProvider("exa-key");
const LEAKY_TEXT =
  "Incorrect API key provided: sk-proj-****WXYZ. You can find your API key at https://platform.openai.com/account/api-keys.";

const apiCallError = (statusCode: number) =>
  new APICallError({
    isRetryable: false,
    message: LEAKY_TEXT,
    requestBodyValues: {},
    statusCode,
    url: "https://api.openai.com/v1/responses",
  });

describe("describeProviderError", () => {
  it("names the provider and what went wrong, never the response body", () => {
    const body = '{"error":"Invalid API key sk-live-1234"}';
    assert.equal(
      describeProviderError(exa, new SearchHttpError("Exa", 401, body)),
      "Exa rejected the API key — update it in Settings → Plugins",
    );
    assert.equal(
      describeProviderError(exa, new SearchHttpError("Exa", 403, body)),
      "Exa rejected the API key — update it in Settings → Plugins",
    );
    assert.equal(
      describeProviderError(exa, new SearchHttpError("Exa", 429, body)),
      "Exa rate-limited the search",
    );
    assert.equal(
      describeProviderError(exa, new SearchHttpError("Exa", 500, body)),
      "Exa failed (HTTP 500)",
    );
    assert.equal(
      describeProviderError(exa, new SearchHttpError("Exa", 504, body)),
      "Exa timed out",
    );
  });

  it("reads timeouts, model call errors and anything else", () => {
    assert.equal(
      describeProviderError(exa, new DOMException("The operation timed out.", "TimeoutError")),
      "Exa timed out",
    );
    assert.equal(
      describeProviderError(exa, new DOMException("This operation was aborted", "AbortError")),
      "Exa timed out",
    );
    assert.equal(describeProviderError(exa, new TypeError("fetch failed")), "Exa failed");
    assert.equal(describeProviderError(exa, "a string"), "Exa failed");
    const gateway = createGatewayProvider("openai/gpt-5");
    assert.equal(describeProviderError(gateway, apiCallError(401)), GATEWAY_SEARCH_REJECTED);
  });

  it("keeps the body out of the error's message", () => {
    const error = new SearchHttpError("Exa", 401, "sk-live-1234");
    assert.equal(error.message, "Exa search failed: HTTP 401");
    assert.equal(error.responseBody, "sk-live-1234");
  });
});

describe("describeCandidateError", () => {
  it("keeps the app's own message for a refused read or write", () => {
    // The shape of the `ORPCError`s the app's services throw.
    const refused = Object.assign(new Error("Employees must be a number."), {
      code: "BAD_REQUEST",
      defined: false,
      name: "ORPCError",
    });
    assert.equal(describeCandidateError(refused), "Employees must be a number.");
  });

  it("gives model errors their kind and anything else a generic reason", () => {
    assert.equal(describeCandidateError(apiCallError(401)), MODEL_ERROR_MESSAGES.rejectedKey);
    assert.equal(
      describeCandidateError(new DOMException("timed out", "TimeoutError")),
      MODEL_ERROR_MESSAGES.timedOut,
    );
    assert.equal(describeCandidateError(new Error(LEAKY_TEXT)), UNEXPECTED_FAILURE);
  });
});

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

/** A gateway model whose deployment key the gateway rejects. */
const gatewayModel = () =>
  createGateway({ apiKey: "deployment-key", fetch: unauthorized })("openai/gpt-5");

describe("AI Gateway credentials", () => {
  it("tells people the deployment's AI_GATEWAY_API_KEY was rejected", async () => {
    const provider = createGatewayProvider(gatewayModel());
    const searchError = await rejectionOf(
      provider.search("acme", { limit: 5, signal: new AbortController().signal }),
    );
    assert.equal(describeProviderError(provider, searchError), GATEWAY_SEARCH_REJECTED);
    assert.match(GATEWAY_SEARCH_REJECTED, /AI_GATEWAY_API_KEY/u);

    const modelError = await rejectionOf(generateText({ model: gatewayModel(), prompt: "x" }));
    assert.equal(describeCandidateError(modelError), MODEL_ERROR_MESSAGES.rejectedGatewayKey);
  });

  it("reads the production form of the rejection, and only that kind of gateway error", () => {
    const unauthenticated = new AISDKError({
      message:
        "Unauthenticated. Configure AI_GATEWAY_API_KEY or use a provider module. Learn more: https://ai-sdk.dev/unauthenticated-ai-gateway",
      name: "GatewayError",
    });
    assert.equal(describeCandidateError(unauthenticated), MODEL_ERROR_MESSAGES.rejectedGatewayKey);
    const other = new AISDKError({ message: "Model not found", name: "GatewayError" });
    assert.equal(describeCandidateError(other), MODEL_ERROR_MESSAGES.failed);
  });
});
