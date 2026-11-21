import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/server";
import { eq } from "@repo/db";
import { activity } from "@repo/db/drizzle-schema";
import { ActionRefusalError } from "@repo/plugin-sdk/server";
import { getTableName } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { DATABASE_ERROR_MESSAGE, pluginFailureMessage, toPluginClientError } from "./plugin-errors";

const postgresError = (message: string) => {
  const error = new Error(message);
  error.name = "PostgresError";

  return error;
};

const failedQuery = () => {
  const query = new QueryBuilder()
    .select({ payload: activity.payload })
    .from(activity)
    .where(eq(activity.organizationId, "org_secret"))
    .toSQL();

  return new DrizzleQueryError(
    query.sql,
    query.params,
    postgresError("canceling statement due to statement timeout"),
  );
};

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
  });

  test("API callers get the plugin's name with the fixed sentence, as an internal error", () => {
    const client = toPluginClientError(failedQuery(), "AI attributes");
    assert.equal(client.code, "INTERNAL_SERVER_ERROR");
    assert.equal(client.message, `AI attributes: ${DATABASE_ERROR_MESSAGE}`);
    assert.ok(!client.message.includes(getTableName(activity)));
  });

  test("a plugin's refusal is the caller's to fix: a 400 in its words, not logged", (t) => {
    const logged = t.mock.method(console, "error", () => null);

    const client = toPluginClientError(
      new ActionRefusalError("Write a prompt: Industry has none saved.\n  at x"),
      "AI enrich",
    );

    assert.equal(client.code, "BAD_REQUEST");
    assert.equal(client.message, "Write a prompt: Industry has none saved.");
    assert.equal(logged.mock.callCount(), 0);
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
