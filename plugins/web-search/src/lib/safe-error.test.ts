import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { APICallError, RetryError } from "ai";

import { SearchHttpError } from "../search/providers/http";
import {
  MODEL_FAILURES,
  UNEXPECTED_FAILURE,
  describeCandidateError,
  describeModelError,
  describeProviderError,
} from "./safe-error";

const exa = { keyLocation: "Settings → Plugins", label: "Exa" };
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
    const gateway = { keyLocation: "Settings → AI & agents", label: "AI Gateway search" };
    assert.equal(
      describeProviderError(gateway, apiCallError(401)),
      "AI Gateway search rejected the API key — update it in Settings → AI & agents",
    );
  });

  it("keeps the body out of the error's message", () => {
    const error = new SearchHttpError("Exa", 401, "sk-live-1234");
    assert.equal(error.message, "Exa search failed: HTTP 401");
    assert.equal(error.responseBody, "sk-live-1234");
  });
});

describe("describeModelError", () => {
  it("reduces a model call error to its kind", () => {
    assert.equal(describeModelError(apiCallError(401)), MODEL_FAILURES.rejectedKey);
    assert.equal(describeModelError(apiCallError(500)), MODEL_FAILURES.failed);
    assert.equal(
      describeModelError(new DOMException("aborted", "AbortError")),
      MODEL_FAILURES.timedOut,
    );
    assert.equal(describeModelError(new Error(LEAKY_TEXT)), MODEL_FAILURES.failed);
  });

  it("reads the last attempt behind retries", () => {
    const retried = new RetryError({
      errors: [apiCallError(429), apiCallError(429)],
      message: LEAKY_TEXT,
      reason: "maxRetriesExceeded",
    });
    assert.equal(describeModelError(retried), MODEL_FAILURES.rateLimited);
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
    assert.equal(describeCandidateError(apiCallError(401)), MODEL_FAILURES.rejectedKey);
    assert.equal(
      describeCandidateError(new DOMException("timed out", "TimeoutError")),
      MODEL_FAILURES.timedOut,
    );
    assert.equal(describeCandidateError(new Error(LEAKY_TEXT)), UNEXPECTED_FAILURE);
  });
});
