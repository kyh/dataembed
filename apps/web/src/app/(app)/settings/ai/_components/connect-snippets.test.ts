import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  claudeCodeCommand,
  claudeCodeSignInCommand,
  curlExample,
  mcpEndpoint,
  mcpServersJson,
} from "./connect-snippets";

const ORIGIN = "https://crm.example.com";
const TOKEN = "de_abc123";

describe("connection snippets", () => {
  test("point MCP clients at /api/mcp, signing in or with the key as a bearer", () => {
    assert.equal(mcpEndpoint(ORIGIN), "https://crm.example.com/api/mcp");
    assert.equal(
      claudeCodeSignInCommand(ORIGIN),
      "claude mcp add --transport http dataembed https://crm.example.com/api/mcp",
    );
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
});
