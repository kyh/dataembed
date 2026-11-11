// The new key's token right after it's created; otherwise a placeholder the person replaces.

export const TOKEN_PLACEHOLDER = "de_your_api_key";

const SERVER_NAME = "dataembed";

export const mcpEndpoint = (origin: string) => `${origin}/api/mcp`;

export const apiBaseUrl = (origin: string) => `${origin}/api/v1`;

/** Claude Code's one-liner: it signs in through the browser (OAuth) on first use. */
export const claudeCodeSignInCommand = (origin: string) =>
  `claude mcp add --transport http ${SERVER_NAME} ${mcpEndpoint(origin)}`;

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

export const curlExample = (origin: string, token: string, workspace: string) =>
  [
    `curl -X POST ${apiBaseUrl(origin)}/records/list \\`,
    `  -H "Authorization: Bearer ${token}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"workspace":"${workspace}","object":"companies","limit":5}'`,
  ].join("\n");
