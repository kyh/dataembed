import type { AiProvider, ApiKeyScope } from "@repo/contract/ai/ai-schema";

/**
 * Copy-paste setup for bring-your-own agents and scripts: the MCP endpoint in the shapes the
 * common clients take, and the OpenAPI surface. Built from the app's origin and, right after a
 * key is created, its token (otherwise a placeholder the person replaces).
 */

export const TOKEN_PLACEHOLDER = "de_your_api_key";

/** The name agents list the server under. */
const SERVER_NAME = "dataembed";

export const mcpEndpoint = (origin: string) => `${origin}/api/mcp`;

export const apiBaseUrl = (origin: string) => `${origin}/api/v1`;

/** Claude Code's one-liner. */
export const claudeCodeCommand = (origin: string, token: string) =>
  `claude mcp add --transport http ${SERVER_NAME} ${mcpEndpoint(origin)} --header "Authorization: Bearer ${token}"`;

/** The `mcpServers` JSON Cursor (`.cursor/mcp.json`) and most other clients read. */
export const mcpServersJson = (origin: string, token: string) =>
  JSON.stringify(
    {
      mcpServers: {
        [SERVER_NAME]: {
          headers: { Authorization: `Bearer ${token}` },
          url: mcpEndpoint(origin),
        },
      },
    },
    null,
    2,
  );

/** A first API call: list a few companies. */
export const curlExample = (origin: string, token: string) =>
  [
    `curl -X POST ${apiBaseUrl(origin)}/records/list \\`,
    `  -H "Authorization: Bearer ${token}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"object":"companies","limit":5}'`,
  ].join("\n");

/** What each scope lets a key do, for the create form. */
export const SCOPE_DESCRIPTIONS: Record<ApiKeyScope, { description: string; label: string }> = {
  "plugins:run": {
    description: "Run plugin actions (find records, fill AI columns) and read their runs.",
    label: "Run plugins",
  },
  "records:read": {
    description: "List, search and read records and their activity.",
    label: "Read records",
  },
  "records:write": {
    description: "Create, update and delete records, and comment on them.",
    label: "Write records",
  },
  "schema:read": {
    description: "See objects, fields and views. Agents need this to know what to query.",
    label: "Read schema",
  },
  "schema:write": {
    description: "Create and change objects, fields and views.",
    label: "Change schema",
  },
};

/** What a new key gets unless the person changes it: an agent that reads and edits records. */
export const DEFAULT_SCOPES: readonly ApiKeyScope[] = [
  "records:read",
  "records:write",
  "schema:read",
];

export const PROVIDER_LABELS: Record<AiProvider, string> = {
  anthropic: "Anthropic",
  gateway: "AI Gateway",
  openai: "OpenAI",
};

/**
 * Models to offer per provider; any other id works too. AI Gateway ids are `vendor/model`, BYO
 * keys take the provider's own id.
 */
export const MODEL_SUGGESTIONS: Record<AiProvider, readonly string[]> = {
  anthropic: ["claude-sonnet-5", "claude-haiku-5"],
  gateway: ["anthropic/claude-sonnet-5", "anthropic/claude-haiku-5", "openai/gpt-5"],
  openai: ["gpt-5", "gpt-5.4-mini"],
};

/** Whether a model id has the shape the provider expects (gateway: `vendor/model`). */
export const modelFitsProvider = (provider: AiProvider, model: string) => {
  const trimmed = model.trim();
  if (trimmed.length === 0) {
    return false;
  }
  return provider === "gateway"
    ? /^[^/\s]+\/[^/\s]+$/u.test(trimmed)
    : !trimmed.includes("/") || trimmed.startsWith(`${provider}/`);
};
