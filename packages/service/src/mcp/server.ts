/**
 * The MCP server for bring-your-own agents (Claude Code, Cursor, Codex, custom ones): the same
 * tools the built-in copilot uses, over stateless Streamable HTTP at `/api/mcp`.
 *
 * Every request authenticates with a workspace API key (`Authorization: Bearer de_…`) and gets a
 * fresh server holding only the tools the key's scopes allow; calls run with the key's scopes
 * and are recorded under its name. There are no MCP sessions and no server-to-client stream:
 * POST carries JSON-RPC and is answered with JSON; GET and DELETE are 405.
 */
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type { AgentTool } from "../agent-tools/agent-tool";
import { agentToolsFor } from "../agent-tools/registry";
import { agentToolErrorMessage } from "../agent-tools/tool-errors";
import { authenticateApiKey, bearerApiKey } from "../api-keys/api-key-auth";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";

export const MCP_SERVER_NAME = "dataembed";
const MCP_SERVER_VERSION = "1.0.0";
const REALM = "dataembed";

/** Sent to clients on initialize: how to work with this server. */
export const MCP_INSTRUCTIONS = [
  "dataembed is a CRM whose objects (People, Companies, Deals, and any table of a connected Postgres) hold records.",
  "Start with describe_workspace: it lists every object with its attributes, select options and references, and the plugin actions available.",
  "Name objects and attributes by the slugs it lists. Prefer precise query_records filters over paging through everything.",
  "Writes are recorded under this API key's name in each record's activity. delete_records can't be undone: confirm with the user first.",
  "Each record has a `path`: append it to the dataembed URL to link the record.",
].join("\n");

const callTool = async (
  workspace: WorkspaceContext,
  tool: AgentTool,
  args: JsonObject,
): Promise<CallToolResult> => {
  try {
    const output = await tool.invoke(workspace, args);
    return { content: [{ text: JSON.stringify(output), type: "text" }] };
  } catch (error) {
    return {
      content: [{ text: agentToolErrorMessage(tool.name, error), type: "text" }],
      isError: true,
    };
  }
};

/** An MCP server exposing the agent tools `workspace` may use, acting as it. */
export const createMcpServer = (workspace: WorkspaceContext) => {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, title: "dataembed CRM", version: MCP_SERVER_VERSION },
    { instructions: MCP_INSTRUCTIONS },
  );
  for (const tool of agentToolsFor(workspace)) {
    server.registerTool(
      tool.name,
      {
        annotations: {
          destructiveHint: tool.effects.destructive,
          idempotentHint: tool.effects.idempotent,
          openWorldHint: tool.effects.openWorld,
          readOnlyHint: !tool.effects.writes,
          title: tool.title,
        },
        description: tool.description,
        inputSchema: tool.inputSchema,
        title: tool.title,
      },
      // The SDK has validated the arguments with the tool's schema; `invoke` re-parses them from
      // plain JSON (idempotent: defaults and trims apply again with the same result).
      (args) => callTool(workspace, tool, jsonObjectSchema.parse(args)),
    );
  }
  return server;
};

const jsonRpcError = (
  status: number,
  message: string,
  headers: Readonly<Record<string, string>> = {},
) =>
  Response.json(
    { error: { code: -32_000, message }, id: null, jsonrpc: "2.0" },
    { headers: { "cache-control": "no-store", ...headers }, status },
  );

/** 401 with a Bearer challenge (RFC 6750), so clients know to send an API key. */
const unauthorized = (message: string, invalidToken: boolean) => {
  const challenge = invalidToken
    ? `Bearer realm="${REALM}", error="invalid_token", error_description="${message}"`
    : `Bearer realm="${REALM}"`;
  return jsonRpcError(401, message, { "www-authenticate": challenge });
};

/**
 * Serves one `/api/mcp` request: authenticate the API key, then hand POSTs to a fresh stateless
 * server. Unexpected failures inside a tool become tool errors, not HTTP errors.
 */
export const handleMcpRequest = async (request: Request): Promise<Response> => {
  const token = bearerApiKey(request.headers);
  if (!token) {
    return unauthorized(
      "Authenticate with a dataembed API key: Authorization: Bearer de_… (create one in Settings → AI & agents).",
      false,
    );
  }
  const auth = await authenticateApiKey(token);
  if (!auth.ok) {
    return unauthorized(auth.message, true);
  }
  if (request.method !== "POST") {
    return jsonRpcError(405, "This MCP server is stateless: send JSON-RPC requests with POST.", {
      allow: "POST",
    });
  }
  const workspace = createWorkspaceContext({
    actor: { id: auth.key.id, name: auth.key.name, type: "api_key" },
    organizationId: auth.key.organizationId,
    role: auth.key.creatorRole,
    scopes: auth.key.scopes,
  });
  const server = createMcpServer(workspace);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    // JSON responses are complete once returned; nothing outlives the request.
    await server.close();
  }
};
