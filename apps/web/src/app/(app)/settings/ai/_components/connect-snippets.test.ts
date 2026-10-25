import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { aiProviderSchema, API_KEY_SCOPES } from "@repo/contract/ai/ai-schema";

import {
  claudeCodeCommand,
  curlExample,
  mcpEndpoint,
  mcpServersJson,
  modelFitsProvider,
  MODEL_SUGGESTIONS,
  SCOPE_DESCRIPTIONS,
} from "./connect-snippets";

const ORIGIN = "https://crm.example.com";
const TOKEN = "de_abc123";

describe("connection snippets", () => {
  test("point MCP clients at /api/mcp with the key as a bearer", () => {
    assert.equal(mcpEndpoint(ORIGIN), "https://crm.example.com/api/mcp");
    assert.equal(
      claudeCodeCommand(ORIGIN, TOKEN),
      'claude mcp add --transport http dataembed https://crm.example.com/api/mcp --header "Authorization: Bearer de_abc123"',
    );
    assert.deepEqual(JSON.parse(mcpServersJson(ORIGIN, TOKEN)), {
      mcpServers: {
        dataembed: {
          headers: { Authorization: "Bearer de_abc123" },
          url: "https://crm.example.com/api/mcp",
        },
      },
    });
  });

  test("call the OpenAPI surface under /api/v1 with a JSON POST", () => {
    const curl = curlExample(ORIGIN, TOKEN);
    assert.match(curl, /^curl -X POST https:\/\/crm\.example\.com\/api\/v1\/records\/list/u);
    assert.match(curl, /Authorization: Bearer de_abc123/u);
  });

  test("explain every scope a key can have", () => {
    for (const scope of API_KEY_SCOPES) {
      assert.ok(SCOPE_DESCRIPTIONS[scope].description.length > 0, scope);
    }
  });
});

describe("modelFitsProvider", () => {
  test("wants vendor/model ids for the gateway and native ids for own keys", () => {
    assert.equal(modelFitsProvider("gateway", "anthropic/claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("gateway", "claude-sonnet-5"), false);
    assert.equal(modelFitsProvider("anthropic", "claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("anthropic", "anthropic/claude-sonnet-5"), true);
    assert.equal(modelFitsProvider("openai", "anthropic/claude-sonnet-5"), false);
    assert.equal(modelFitsProvider("openai", " "), false);
  });

  test("suggests only ids that fit their provider", () => {
    for (const provider of aiProviderSchema.options) {
      for (const model of MODEL_SUGGESTIONS[provider]) {
        assert.ok(modelFitsProvider(provider, model), `${provider}: ${model}`);
      }
    }
  });
});
