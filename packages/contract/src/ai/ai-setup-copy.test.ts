import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  aiSettingsPageStatus,
  aiSetupMessageFor,
  ASK_ADMIN_FOR_AI,
  pointsToAiSettings,
} from "./ai-setup-copy";

const SERVICE_MESSAGE =
  "AI is not configured: this deployment has no AI Gateway key. Add your own Anthropic or OpenAI key in Settings → AI & agents.";

describe("aiSettingsPageStatus", () => {
  test("nothing to say when AI can run", () => {
    assert.equal(
      aiSettingsPageStatus(
        { gatewayAvailable: true, hasApiKey: false, provider: "gateway", ready: true },
        false,
      ),
      null,
    );
  });

  test("admins are pointed at the form below, never at the page they are on", () => {
    const noGateway = aiSettingsPageStatus(
      { gatewayAvailable: false, hasApiKey: false, provider: "gateway", ready: false },
      true,
    );
    const noKey = aiSettingsPageStatus(
      { gatewayAvailable: false, hasApiKey: false, provider: "openai", ready: false },
      true,
    );
    const unreadable = aiSettingsPageStatus(
      { gatewayAvailable: false, hasApiKey: true, provider: "anthropic", ready: false },
      true,
    );
    assert.match(noGateway ?? "", /Add an Anthropic or OpenAI key below\.$/u);
    assert.match(noKey ?? "", /add your OpenAI API key below\.$/u);
    assert.match(
      unreadable ?? "",
      /Anthropic API key can't be read anymore.*Enter the key again below\.$/u,
    );
    for (const message of [noGateway, noKey, unreadable]) {
      assert.equal(pointsToAiSettings(message), false);
    }
  });

  test("members are asked to go to an admin", () => {
    assert.equal(
      aiSettingsPageStatus(
        { gatewayAvailable: false, hasApiKey: true, provider: "anthropic", ready: false },
        false,
      ),
      ASK_ADMIN_FOR_AI,
    );
  });
});

describe("aiSetupMessageFor", () => {
  test("admins read the service's message, which says where to fix it", () => {
    assert.equal(aiSetupMessageFor(SERVICE_MESSAGE, true), SERVICE_MESSAGE);
  });

  test("members get the ask-an-admin copy instead of the settings hint", () => {
    assert.equal(aiSetupMessageFor(SERVICE_MESSAGE, false), ASK_ADMIN_FOR_AI);
  });

  test("messages about anything else pass through", () => {
    const search = "Add an Exa, Parallel or Firecrawl API key to search the web.";
    assert.equal(aiSetupMessageFor(search, false), search);
  });
});
