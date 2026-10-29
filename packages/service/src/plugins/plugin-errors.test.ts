import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";
import { APICallError } from "ai";
import { DrizzleQueryError } from "drizzle-orm/errors";

import {
  DATABASE_ERROR_MESSAGE,
  isPermanentFailure,
  pluginFailureMessage,
  toPluginClientError,
} from "./plugin-errors";

/** A driver error as postgres.js names it. */
const postgresError = (message: string) => {
  const error = new Error(message);
  error.name = "PostgresError";
  return error;
};

/** What drizzle throws when a query fails: the SQL and its parameters in the message. */
const failedQuery = () =>
  new DrizzleQueryError(
    'select "value" from "record_value" where "organization_id" = $1',
    ["org_secret"],
    postgresError("canceling statement due to statement timeout"),
  );

describe("plugin failure messages", () => {
  test("our database's errors become a fixed sentence, wherever they sit in the chain", () => {
    assert.equal(pluginFailureMessage(failedQuery()), DATABASE_ERROR_MESSAGE);
    assert.equal(
      pluginFailureMessage(new Error('Failed query: update "run" set …\nparams: x')),
      DATABASE_ERROR_MESSAGE,
    );
    assert.equal(
      pluginFailureMessage(postgresError('relation "x" does not exist')),
      DATABASE_ERROR_MESSAGE,
    );
    assert.equal(
      pluginFailureMessage(new Error("Saving the batch failed", { cause: failedQuery() })),
      DATABASE_ERROR_MESSAGE,
    );
    assert.equal(isPermanentFailure(failedQuery()), false, "retried like any transient error");
  });

  test("API callers get the plugin's name with the fixed sentence, as an internal error", () => {
    const client = toPluginClientError(failedQuery(), "AI attributes");
    assert.equal(client.code, "INTERNAL_SERVER_ERROR");
    assert.equal(client.message, `AI attributes: ${DATABASE_ERROR_MESSAGE}`);
    assert.ok(!client.message.includes("record_value"));
  });

  test("a failed model call reads in the SDK's words, never the provider's text", () => {
    const refused = new APICallError({
      isRetryable: false,
      message: "Invalid request for org-secret-123: max_tokens too large",
      requestBodyValues: {},
      statusCode: 400,
      url: "https://api.anthropic.com/v1/messages",
    });
    assert.equal(pluginFailureMessage(refused), MODEL_ERROR_MESSAGES.failed);
    const client = toPluginClientError(refused, "AI attributes");
    assert.equal(client.code, "BAD_GATEWAY");
    assert.equal(client.message, `AI attributes: ${MODEL_ERROR_MESSAGES.failed}`);
  });

  test("service errors and plugin-authored messages are kept", () => {
    const forbidden = new ORPCError("FORBIDDEN", { message: "Only workspace admins can do this." });
    assert.equal(pluginFailureMessage(forbidden), "Only workspace admins can do this.");
    assert.equal(toPluginClientError(forbidden, "AI attributes"), forbidden);
    assert.equal(
      pluginFailureMessage(new Error("Every search provider failed.\n  at x.ts:1")),
      "Every search provider failed.",
    );
    assert.equal(
      toPluginClientError(new Error("No search provider is configured."), "Web search").message,
      "Web search: No search provider is configured.",
    );
  });
});
