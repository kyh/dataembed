import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { aiSettings } from "@repo/db/drizzle-schema";
import { eq } from "@repo/db";
import { APICallError } from "ai";

import { openSecret, sealSecret } from "../crypto/secret-box";
import { apiKeyWorkspace, hasCode } from "../plugins/testing";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { aiKeyAad } from "./ai-config";
import { getAiSettings, testAiSettings, updateAiSettings } from "./ai-settings";
import { getWorkspaceModel } from "./model";
import { describeModelError } from "./model-errors";

/**
 * AI settings on a real workspace (the test environment has no AI Gateway key): defaults for a
 * missing row, BYO keys sealed per workspace and never returned, readiness, provider switches,
 * validation, and model-error wording.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const KEY = "sk-ant-test-never-returned";

describe("AI settings", { skip }, () => {
  let fixture: TestWorkspace;

  before(async () => {
    fixture = await createTestWorkspace();
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("defaults to the gateway, which isn't available without a key", async () => {
    const settings = await getAiSettings(fixture.organizationId);
    assert.deepEqual(settings, {
      gatewayAvailable: false,
      hasApiKey: false,
      model: "anthropic/claude-sonnet-5",
      provider: "gateway",
      ready: false,
      statusMessage:
        "AI is not configured: this deployment has no AI Gateway key. Add your own Anthropic or OpenAI key in Settings → AI & agents.",
    });
    assert.equal(await getWorkspaceModel(fixture.organizationId), null);
    assert.deepEqual(await testAiSettings(fixture.workspace), {
      message: settings.statusMessage,
      ok: false,
    });
  });

  test("tests unsaved settings without saving them", async () => {
    const stored = await db.query.aiSettings.findFirst({
      where: { organizationId: fixture.organizationId },
    });
    const result = await testAiSettings(fixture.workspace, {
      apiKey: "bogus",
      model: "claude-sonnet-5",
      provider: "anthropic",
    });
    assert.equal(result.ok, false);
    // The provider answers 401 when it is reachable; offline, the call fails to connect.
    assert.match(
      result.message,
      /^The provider rejected the API key\.|reach|connect|network|didn't answer/iu,
    );
    const unchanged = await db.query.aiSettings.findFirst({
      where: { organizationId: fixture.organizationId },
    });
    assert.deepEqual(unchanged, stored);
    // Without a key and with another provider than the stored one, there's nothing to test with.
    assert.deepEqual(
      await testAiSettings(fixture.workspace, { model: "gpt-5", provider: "openai" }),
      {
        message: "AI is not configured: add your OpenAI API key in Settings → AI & agents.",
        ok: false,
      },
    );
    await assert.rejects(
      testAiSettings(fixture.workspace, {
        apiKey: "x",
        model: "anthropic/claude-sonnet-5",
        provider: "gateway",
      }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      testAiSettings(fixture.workspace, { model: "no-vendor", provider: "gateway" }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("stores a BYO key sealed to the workspace and never returns it", async () => {
    const settings = await updateAiSettings(fixture.workspace, {
      apiKey: KEY,
      model: "anthropic/claude-sonnet-5",
      provider: "anthropic",
    });
    assert.deepEqual(settings, {
      gatewayAvailable: false,
      hasApiKey: true,
      model: "claude-sonnet-5",
      provider: "anthropic",
      ready: true,
      statusMessage: null,
    });
    assert.ok(!JSON.stringify(settings).includes(KEY));
    const row = await db.query.aiSettings.findFirst({
      where: { organizationId: fixture.organizationId },
    });
    const envelope = row?.secret ?? "";
    assert.ok(envelope.startsWith("v1.") && !envelope.includes(KEY));
    assert.equal(openSecret(envelope, aiKeyAad(fixture.organizationId)), KEY);
    const model = await getWorkspaceModel(fixture.organizationId);
    assert.equal(model?.provider, "anthropic");
    assert.equal(model?.modelId, "claude-sonnet-5");
  });

  test("keeps the key on a model change, drops it on a provider change", async () => {
    const kept = await updateAiSettings(fixture.workspace, {
      model: "claude-haiku-5",
      provider: "anthropic",
    });
    assert.equal(kept.hasApiKey, true);
    const switched = await updateAiSettings(fixture.workspace, {
      model: "gpt-5.4-mini",
      provider: "openai",
    });
    assert.equal(switched.hasApiKey, false);
    assert.equal(switched.ready, false);
    assert.equal(
      switched.statusMessage,
      "AI is not configured: add your OpenAI API key in Settings → AI & agents.",
    );
    await updateAiSettings(fixture.workspace, {
      apiKey: "sk-openai-test",
      model: "gpt-5.4-mini",
      provider: "openai",
    });
    const cleared = await updateAiSettings(fixture.workspace, {
      apiKey: null,
      model: "gpt-5.4-mini",
      provider: "openai",
    });
    assert.equal(cleared.hasApiKey, false);
  });

  test("validates model ids and refuses a key for the gateway", async () => {
    await assert.rejects(
      updateAiSettings(fixture.workspace, { model: "claude-sonnet-5", provider: "gateway" }),
      /vendor\/model/u,
    );
    await assert.rejects(
      updateAiSettings(fixture.workspace, { model: "openai/gpt-5", provider: "anthropic" }),
      hasCode("BAD_REQUEST"),
    );
    await assert.rejects(
      updateAiSettings(fixture.workspace, {
        apiKey: "x",
        model: "anthropic/claude-sonnet-5",
        provider: "gateway",
      }),
      /deployment's credentials/u,
    );
  });

  test("reports a key sealed for another workspace as unreadable", async () => {
    await db
      .update(aiSettings)
      .set({ provider: "anthropic", secret: sealSecret(KEY, aiKeyAad("another-workspace")) })
      .where(eq(aiSettings.organizationId, fixture.organizationId));
    const settings = await getAiSettings(fixture.organizationId);
    assert.equal(settings.hasApiKey, true);
    assert.equal(settings.ready, false);
    assert.match(settings.statusMessage ?? "", /can't be read anymore/u);
    assert.equal(await getWorkspaceModel(fixture.organizationId), null);
  });

  test("only people change AI settings", async () => {
    const key = apiKeyWorkspace(fixture.organizationId, ["records:write", "plugins:run"]);
    await assert.rejects(
      updateAiSettings(key, { model: "anthropic/claude-sonnet-5", provider: "gateway" }),
      hasCode("FORBIDDEN"),
    );
    await assert.rejects(testAiSettings(key), hasCode("FORBIDDEN"));
  });
});

const apiError = (statusCode: number) =>
  new APICallError({
    message: `Provider said no; request body had secrets`,
    requestBodyValues: {},
    statusCode,
    url: "https://api.example.com",
  });

describe("describeModelError", () => {
  test("turns provider failures into actionable messages without their details", () => {
    assert.equal(
      describeModelError(apiError(401)),
      "The provider rejected the API key. Check it in Settings → AI & agents.",
    );
    assert.match(describeModelError(apiError(404)), /model isn't available/u);
    assert.match(describeModelError(apiError(429)), /rate limiting/u);
    assert.equal(
      describeModelError(apiError(503)),
      "The provider had an error (503). Try again later.",
    );
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    assert.equal(describeModelError(timeout), "The model didn't answer in time.");
    const offline = new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    assert.equal(describeModelError(offline), "Couldn't reach the model provider.");
    assert.equal(describeModelError("weird"), "The model call failed.");
  });
});
