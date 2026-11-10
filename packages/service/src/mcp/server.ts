// Each request gets a fresh server listing the tools its credential may call now; a call goes
// through the app router as the credential, so it is authorized and recorded exactly as on
// `/api/v1`. 2026-07-28 requests go through the SDK's `createMcpHandler`; 2025-era ones to a
// stateless transport of our own, since the entry's fallback answers with event streams. No MCP
// sessions or server-to-client stream: GET and DELETE are 405, and `subscriptions/listen` ends once
// acknowledged (`listChanged: false`).
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import type { CallToolResult, JSONValue } from "@modelcontextprotocol/server";
import {
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  isJSONRPCRequest,
  isJsonContentType,
  isLegacyRequest,
  PARSE_ERROR,
  readRequestBody,
  Server,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import type { AccessTokenAuthorization } from "better-auth/oauth2";
import {
  createDpopReplayStore,
  DPOP_SIGNING_ALGORITHMS,
  enforceDpopBinding,
  isDpopBindingError,
  parseAccessTokenAuthorization,
} from "better-auth/oauth2";

import type { AgentPrincipal } from "../agent-tools/call";
import { callAgentTool } from "../agent-tools/call";
import type { AgentCallOutcome } from "../agent-tools/call-outcome";
import type { AgentTool } from "../agent-tools/registry";
import { isAgentToken } from "../agent/agent-token";
import { authenticateAgentToken } from "../agent/session-principal";
import { agentToolsFor, findAgentTool, listedTool } from "../agent-tools/registry";
import { authenticateApiKey, isApiKeyToken } from "../api-keys/api-key-auth";
import { getAuth } from "../auth/auth";
import {
  authenticateOAuthToken,
  isOAuthToken,
  MCP_RESOURCE,
  MCP_RESOURCE_METADATA_URL,
  OAUTH_SCOPES,
} from "../oauth/oauth-auth";
import { countAgentSessionRequest, countCredentialRequest, RATE_LIMITS } from "../rate-limit";
import { apiKeyWorkspace, copilotWorkspace, oauthWorkspace } from "../workspace/resolve-workspace";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { mcpInstructions } from "./instructions";

export const MCP_SERVER_NAME = "dataembed";
const MCP_SERVER_VERSION = "1.0.0";
const REALM = "dataembed";

const textResult = (text: string): CallToolResult => ({ content: [{ text, type: "text" }] });

const errorResult = (message: string): CallToolResult => ({
  content: [{ text: message, type: "text" }],
  isError: true,
});

// A held call's approval is data too, so a client follows it with approvals_get without reading
// the sentence; the text stays, since a thread's history keeps only text.
const toolResultOf = (outcome: AgentCallOutcome): CallToolResult => {
  switch (outcome.kind) {
    case "ran": {
      return textResult(outcome.text);
    }
    case "held": {
      return { ...errorResult(outcome.text), structuredContent: { approval: outcome.approval } };
    }
    case "failed": {
      return errorResult(outcome.text);
    }
    default: {
      throw outcome satisfies never;
    }
  }
};

const workspaceOf = (principal: AgentPrincipal): WorkspaceContext => {
  switch (principal.kind) {
    case "api_key": {
      return apiKeyWorkspace(principal.key);
    }
    case "agent": {
      return copilotWorkspace(principal);
    }
    case "oauth": {
      return oauthWorkspace(principal.grant);
    }
    default: {
      throw principal satisfies never;
    }
  }
};

/** An agent session has its own, higher limit: its workflows fan out. */
const limitRefusing = async (principal: AgentPrincipal, workspace: WorkspaceContext) => {
  if (principal.kind === "agent") {
    return (await countAgentSessionRequest(principal.agentSessionId))
      ? null
      : RATE_LIMITS.agentSession;
  }
  return (await countCredentialRequest(workspace.actor.id)) ? null : RATE_LIMITS.credential;
};

interface Serving {
  instructions: string | undefined;
  origin: string;
  principal: AgentPrincipal;
  tools: readonly AgentTool[];
}

// The SDK's low-level `Server` on purpose: `McpServer` registers every tool per instance, converts
// schemas on every list, validates with its own messages and refuses an unlisted tool. Here a call
// to an unlisted tool still reaches the router, which says what the credential lacks.
const createMcpServer = ({ instructions, origin, principal, tools }: Serving) => {
  const server = new Server(
    { name: MCP_SERVER_NAME, title: "dataembed CRM", version: MCP_SERVER_VERSION },
    { capabilities: { tools: { listChanged: false } }, instructions },
  );
  server.setRequestHandler("tools/list", () => ({ tools: tools.map(listedTool) }));
  server.setRequestHandler("tools/call", async ({ params }) => {
    const tool = findAgentTool(params.name);
    if (!tool) {
      return errorResult(`There is no tool named ${params.name}.`);
    }
    return toolResultOf(await callAgentTool(principal, tool, params.arguments ?? {}, origin));
  });
  return server;
};

// An entry per request, so its `onerror` hears this request alone. It can't tell the client's
// mistakes (4xx) from SDK failures (500), so only a 5xx answer is logged. The default response
// mode already answers with one JSON body here (`responseMode: "json"` would warn each time).
const serveModern = async (request: Request, body: JSONValue, serving: Serving) => {
  const reported: Error[] = [];
  const entry = createMcpHandler(() => createMcpServer(serving), {
    legacy: "reject",
    onerror: (error) => {
      reported.push(error);
    },
  });
  const response = await entry.fetch(request, { parsedBody: body });
  if (response.status >= 500) {
    console.error(`[mcp] a 2026-07-28 request failed (${response.status})`, ...reported);
  }
  return response;
};

const serveLegacy = async (request: Request, body: JSONValue, serving: Serving) => {
  const server = createMcpServer(serving);
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody: body });
  } finally {
    // JSON responses are complete once returned; nothing outlives the request.
    await server.close();
  }
};

const jsonRpcError = (
  status: number,
  message: string,
  {
    code = -32_000,
    headers = {},
  }: { code?: number; headers?: Readonly<Record<string, string>> } = {},
) =>
  Response.json(
    { error: { code, message }, id: null, jsonrpc: "2.0" },
    { headers: { "cache-control": "no-store", ...headers }, status },
  );

/** An auth-param value as RFC 6750 quotes it: printable ASCII without quotes or backslashes. */
const quotable = (text: string) => text.replaceAll(/[^\u0020-\u007E]|["\\]/gu, "");

interface Refusal {
  error: "invalid_dpop_proof" | "invalid_token";
  message: string;
  scheme: "Bearer" | "DPoP";
}

/** Lists every scope; consent narrows it (write by default, admin only when picked). */
const unauthorized = (message: string, refusal: Refusal | null) => {
  const error = refusal
    ? [`error="${refusal.error}"`, `error_description="${quotable(refusal.message)}"`]
    : [];
  const challenge =
    refusal?.scheme === "DPoP"
      ? `DPoP ${[`algs="${DPOP_SIGNING_ALGORITHMS.join(" ")}"`, ...error].join(", ")}`
      : `Bearer ${[
          `realm="${REALM}"`,
          `resource_metadata="${MCP_RESOURCE_METADATA_URL}"`,
          `scope="${OAUTH_SCOPES.join(" ")}"`,
          ...error,
        ].join(", ")}`;
  return jsonRpcError(401, message, { headers: { "www-authenticate": challenge } });
};

const NO_CREDENTIAL = `Sign in: add this server's URL to your MCP client and connect it (OAuth), or send a dataembed API key: Authorization: Bearer de_… (${AI_SETTINGS_LOCATION}).`;

type Authenticated = { ok: true; principal: AgentPrincipal } | ({ ok: false } & Refusal);

const invalidToken = (message: string, { scheme }: AccessTokenAuthorization): Authenticated => ({
  error: "invalid_token",
  message,
  ok: false,
  scheme: scheme === "DPoP" ? "DPoP" : "Bearer",
});

/**
 * RFC 9449: a DPoP-bound token needs the DPoP scheme and a fresh, single-use proof for this method,
 * URL and token (the auth database keeps each proof's id until it expires); others, Bearer.
 */
const dpopRefusal = async (
  request: Request,
  authorization: AccessTokenAuthorization,
  dpopKey: string | null,
): Promise<Refusal | null> => {
  const { internalAdapter } = await getAuth().$context;
  try {
    await enforceDpopBinding({
      authorization,
      method: request.method,
      payload: dpopKey === null ? {} : { cnf: { jkt: dpopKey } },
      proofJwt: request.headers.get("dpop"),
      replayStore: createDpopReplayStore(internalAdapter),
      url: MCP_RESOURCE,
    });
    return null;
  } catch (error) {
    if (!isDpopBindingError(error)) {
      throw error;
    }
    return { error: error.code, message: error.message, scheme: "DPoP" };
  }
};

const authenticate = async (
  request: Request,
  authorization: AccessTokenAuthorization,
): Promise<Authenticated> => {
  const { scheme, token } = authorization;
  if (isOAuthToken(token)) {
    const result = await authenticateOAuthToken(token);
    if (!result.ok) {
      return invalidToken(result.message, authorization);
    }
    const refusal = await dpopRefusal(request, authorization, result.dpopKey);
    return refusal
      ? { ok: false, ...refusal }
      : { ok: true, principal: { grant: result.grant, kind: "oauth" } };
  }
  if (isApiKeyToken(token)) {
    if (scheme !== "Bearer") {
      return invalidToken("An API key is sent as Authorization: Bearer de_….", authorization);
    }
    const result = await authenticateApiKey(token);
    return result.ok
      ? { ok: true, principal: { key: result.key, kind: "api_key" } }
      : invalidToken(result.message, authorization);
  }
  if (isAgentToken(token)) {
    if (scheme !== "Bearer") {
      return invalidToken("An agent token is sent as Authorization: Bearer dea_….", authorization);
    }
    const result = await authenticateAgentToken(token);
    return result.ok
      ? { ok: true, principal: result.principal }
      : invalidToken(result.message, authorization);
  }
  return invalidToken("That isn't a dataembed access token or API key.", authorization);
};

/** Read once under the SDK's bound (4 MiB): both eras' servers take it parsed. */
const readJsonRpcBody = async (
  request: Request,
): Promise<{ body: JSONValue } | { refusal: Response }> => {
  try {
    const read = await readRequestBody(request, DEFAULT_MAX_REQUEST_BODY_SIZE);
    if (read.tooLarge) {
      return {
        refusal: jsonRpcError(
          413,
          `Payload Too Large: Request body must not exceed ${DEFAULT_MAX_REQUEST_BODY_SIZE} bytes`,
        ),
      };
    }
    const body: JSONValue = JSON.parse(read.text);
    return { body };
  } catch {
    // Not JSON, or a body its client stopped sending.
    return { refusal: jsonRpcError(400, "Parse error: Invalid JSON", { code: PARSE_ERROR }) };
  }
};

/**
 * Not from `mcp-protocol-version`: the 2025 spec doesn't rule it out on `initialize`, and some
 * clients (the Java SDK) send it on every request.
 */
const opensConnection = (body: JSONValue) =>
  [body]
    .flat()
    .some(
      (message) =>
        isJSONRPCRequest(message) &&
        (message.method === "initialize" || message.method === "server/discover"),
    );

export const handleMcpRequest = async (request: Request): Promise<Response> => {
  const authorization = parseAccessTokenAuthorization(request.headers.get("authorization"));
  if (!authorization || authorization.scheme === "Unknown") {
    return unauthorized(NO_CREDENTIAL, null);
  }
  const authenticated = await authenticate(request, authorization);
  if (!authenticated.ok) {
    return unauthorized(authenticated.message, authenticated);
  }
  // After authenticate: a client finds OAuth from the 401 challenge, whatever method it probes with.
  if (request.method !== "POST") {
    return jsonRpcError(405, "This MCP server is stateless: send JSON-RPC requests with POST.", {
      headers: { allow: "POST" },
    });
  }
  const { principal } = authenticated;
  const workspace = workspaceOf(principal);
  const limited = await limitRefusing(principal, workspace);
  if (limited) {
    return jsonRpcError(429, limited.message, { headers: { "retry-after": "60" } });
  }
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return jsonRpcError(415, "Unsupported Media Type: Content-Type must be application/json");
  }
  const read = await readJsonRpcBody(request);
  if ("refusal" in read) {
    return read.refusal;
  }
  const { body } = read;
  const serving: Serving = {
    instructions: opensConnection(body) ? await mcpInstructions(workspace) : undefined,
    origin: new URL(request.url).origin,
    principal,
    tools: agentToolsFor(workspace),
  };
  return (await isLegacyRequest(request, body))
    ? serveLegacy(request, body, serving)
    : serveModern(request, body, serving);
};
