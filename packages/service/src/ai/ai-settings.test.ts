import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { aiSettings } from "@repo/db/drizzle-schema";
import { eq } from "@repo/db";
import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";
import { APICallError, LoadAPIKeyError, NoSuchModelError, RetryError } from "ai";

import { openSecret, sealSecret } from "../crypto/secret-box";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { FakeAnthropic } from "../testing/fake-anthropic";
import { startFakeAnthropic } from "../testing/fake-anthropic";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { aiKeyAad } from "./ai-config";
import {
  describeTestFailure,
  getAiSettings,
  setAiApiKey,
  testAiSettings,
  updateAiSettings,
} from "./ai-settings";
import { getWorkspaceModel } from "./model";

/**
 * AI settings on a real workspace (the test environment has no AI Gateway key; a local stand-in
 * for Anthropic's API answers key tests): defaults for a missing row, BYO keys tested, then sealed
 * per workspace and never returned, readiness, provider switches, validation, and model-error
 * wording.
 */
const KEY = "sk-ant-test-never-returned";

describe("AI settings", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let anthropic: FakeAnthropic;

  before(async () => {
    fixture = await createTestWorkspace();
    anthropic = await startFakeAnthropic(KEY);
  });

  after(async () => {
    await anthropic.stop();
    await fixture.remove();
    await closeTestPools();
  });

  const storedRow = () =>
    db.query.aiSettings.findFirst({ where: { organizationId: fixture.organizationId } });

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
    assert.deepEqual(await testAiSettings(fixture.workspace, {}), {
      message: settings.statusMessage,
      ok: false,
    });
  });

  test("tests another provider or model without saving anything", async () => {
    const stored = await storedRow();
    // Another provider than the stored one is tested without a key: nothing to test with.
    assert.deepEqual(
      await testAiSettings(fixture.workspace, { model: "gpt-5", provider: "openai" }),
      {
        message: "AI is not configured: add your OpenAI API key in Settings → AI & agents.",
        ok: false,
      },
    );
    await assert.rejects(
      testAiSettings(fixture.workspace, { model: "no-vendor", provider: "gateway" }),
      hasCode("BAD_REQUEST"),
    );
    assert.deepEqual(await storedRow(), stored);
  });

  test("a key the provider refuses is not stored", async () => {
    const stored = await storedRow();
    await assert.rejects(
      setAiApiKey(fixture.workspace, {
        apiKey: "sk-ant-bogus",
        model: "claude-sonnet-5",
        provider: "anthropic",
      }),
      (error: Error) =>
        hasCode("BAD_REQUEST")(error) &&
        error.message === `The key wasn't saved: ${MODEL_ERROR_MESSAGES.rejectedKey}`,
    );
    assert.equal(anthropic.keys.at(-1), "sk-ant-bogus", "it was tested with the provider");
    assert.deepEqual(await storedRow(), stored, "nothing changed");
  });

  test("stores a tested BYO key with its provider and model, sealed, never returned", async () => {
    const settings = await setAiApiKey(fixture.workspace, {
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
    const stored = await storedRow();
    const envelope = stored?.secret ?? "";
    assert.ok(envelope.startsWith("v1.") && !envelope.includes(KEY));
    assert.equal(openSecret(envelope, aiKeyAad(fixture.organizationId)), KEY);
    const model = await getWorkspaceModel(fixture.organizationId);
    assert.equal(model?.provider, "anthropic");
    assert.equal(model?.modelId, "claude-sonnet-5");
    // The stored settings and key test fine.
    assert.deepEqual(await testAiSettings(fixture.workspace, {}), {
      message: "claude-sonnet-5 answered.",
      ok: true,
    });
  });

  test("keeps the key on a model change, drops it on a provider change, clears it with null", async () => {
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
    await setAiApiKey(fixture.workspace, {
      apiKey: KEY,
      model: "claude-sonnet-5",
      provider: "anthropic",
    });
    const cleared = await setAiApiKey(fixture.workspace, {
      apiKey: null,
      model: "claude-sonnet-5",
      provider: "anthropic",
    });
    assert.equal(cleared.hasApiKey, false);
    assert.equal(cleared.provider, "anthropic");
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
      setAiApiKey(fixture.workspace, {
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
});

const apiError = (statusCode: number) =>
  new APICallError({
    message: `Provider said no; request body had secrets`,
    requestBodyValues: {},
    statusCode,
    url: "https://api.example.com",
  });

describe("describeTestFailure", () => {
  test("words provider failures like every surface, without their details", () => {
    assert.equal(describeTestFailure(apiError(401)), MODEL_ERROR_MESSAGES.rejectedKey);
    assert.equal(describeTestFailure(apiError(404)), MODEL_ERROR_MESSAGES.modelNotFound);
    assert.equal(describeTestFailure(apiError(429)), MODEL_ERROR_MESSAGES.rateLimited);
    assert.equal(
      describeTestFailure(apiError(503)),
      "The model provider had an error (HTTP 503). Try again later.",
    );
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    assert.equal(describeTestFailure(timeout), MODEL_ERROR_MESSAGES.timedOut);
    const offline = new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    assert.equal(describeTestFailure(offline), MODEL_ERROR_MESSAGES.unreachable);
    assert.equal(describeTestFailure("weird"), MODEL_ERROR_MESSAGES.failed);
  });

  test("shows the admin the first line of a request the provider refused for another reason", () => {
    assert.equal(
      describeTestFailure(apiError(400)),
      "The provider rejected the request: Provider said no; request body had secrets",
    );
  });

  test("explains a failure after retries by its last attempt", () => {
    const retried = (lastError: Error) =>
      new RetryError({
        errors: [apiError(500), lastError],
        message: "Failed after 2 attempts.",
        reason: "maxRetriesExceeded",
      });
    assert.equal(describeTestFailure(retried(apiError(429))), MODEL_ERROR_MESSAGES.rateLimited);
    assert.equal(describeTestFailure(retried(apiError(401))), MODEL_ERROR_MESSAGES.rejectedKey);
    const unreachable = new APICallError({
      cause: { code: "ECONNREFUSED" },
      message: "Cannot connect to API: connect ECONNREFUSED",
      requestBodyValues: {},
      url: "https://api.example.com",
    });
    assert.equal(describeTestFailure(retried(unreachable)), MODEL_ERROR_MESSAGES.unreachable);
  });

  test("names the AI Gateway's credentials, a missing key and an unknown model", () => {
    const gatewayAuth = new Error("Invalid API key");
    gatewayAuth.name = "GatewayAuthenticationError";
    const unauthenticated = new Error("Unauthenticated request to AI Gateway.");
    unauthenticated.name = "GatewayError";
    for (const error of [gatewayAuth, unauthenticated]) {
      assert.equal(describeTestFailure(error), MODEL_ERROR_MESSAGES.rejectedGatewayKey);
    }
    assert.equal(
      describeTestFailure(new LoadAPIKeyError({ message: "Anthropic API key is missing." })),
      MODEL_ERROR_MESSAGES.noKey,
    );
    assert.equal(
      describeTestFailure(new NoSuchModelError({ modelId: "nope", modelType: "languageModel" })),
      MODEL_ERROR_MESSAGES.modelNotFound,
    );
  });
});
