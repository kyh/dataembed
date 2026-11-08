/**
 * The MCP server for bring-your-own agents (Claude, ChatGPT, Claude Code, Cursor, custom ones):
 * every agent tool of the contract (`agent-tools/registry.ts`), the same ones the built-in
 * copilot has, over stateless Streamable HTTP at `/api/mcp`.
 *
 * Each POST authenticates its credential — an app connected over OAuth (`Bearer deo_…`, or
 * `DPoP deo_…` with a proof of the key a token is bound to, RFC 9449), a workspace API key
 * (`Bearer de_…`) or one of our agent's sessions (`Bearer dea_…`, `agent/session-principal.ts`)
 * — counts against the credential's request limit (an agent session's own, higher one), and gets
 * a fresh server listing the tools the credential may call: its person's role now and its scope. A request
 * without a valid credential gets 401 with a Bearer challenge naming the protected resource
 * metadata, which is how an MCP client finds where to sign in (a DPoP challenge when the request
 * or its token is DPoP's). Tool definitions are built once at module load; a call goes through
 * the app router as the credential (`callAgentTool`), so it is authorized, validated and
 * recorded under the credential's name exactly as on `/api/v1`.
 *
 * Both protocol eras are served, each answered with JSON. The 2026-07-28 revision (each request
 * carries its own `_meta` envelope; `server/discover` opens a connection) goes through the SDK's
 * entry, `createMcpHandler`. A 2025-era request (the `initialize` handshake, what most clients
 * speak today) goes to a stateless transport of our own: the entry's fallback for them answers
 * with event streams. There are no MCP sessions and no server-to-client stream: GET and DELETE
 * are 405, and a 2026-07-28 `subscriptions/listen` (which the SDK always answers as an event
 * stream, as the spec says) ends right after it is acknowledged, with nothing honored: the server
 * sends no change notifications (`listChanged: false`).
 */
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

/**
 * The workspace a credential acts in, as the router resolves it: its person's role now, its
 * scope, and the credential itself as the actor.
 */
const workspaceOf = (principal: AgentPrincipal): WorkspaceContext => {
  switch (principal.kind) {
    case "api_key": {
      return apiKeyWorkspace(principal.key);
    }
    case "copilot": {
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

/**
 * Counts the request against its credential's limit: an agent session's own (its workflows fan
 * out), or the key's or grant's. The limit refused, or null when it is within it.
 */
const limitRefusing = async (principal: AgentPrincipal, workspace: WorkspaceContext) => {
  if (principal.kind === "copilot") {
    return (await countAgentSessionRequest(principal.agentSessionId))
      ? null
      : RATE_LIMITS.agentSession;
  }
  return (await countCredentialRequest(workspace.actor.id)) ? null : RATE_LIMITS.credential;
};

/** What a request's server is built from. */
interface Serving {
  /** For a request that opens a connection: the instructions generated for the credential. */
  instructions: string | undefined;
  /** The origin the request came in on, for links. */
  origin: string;
  principal: AgentPrincipal;
  /** The tools the credential may call. */
  tools: readonly AgentTool[];
}

/**
 * A server for one request. The SDK's low-level `Server`, on purpose: the high-level `McpServer`
 * registers every tool on each instance and converts each input schema again on every
 * `tools/list`, validates input with its own messages, and refuses a tool it doesn't list. Here
 * the definitions are built once, the list is the credential's, and a call to a tool it isn't
 * listed still reaches the router, which says what the credential lacks.
 */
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
    const outcome = await callAgentTool(principal, tool, params.arguments ?? {}, origin);
    return outcome.ok ? textResult(outcome.text) : errorResult(outcome.message);
  });
  return server;
};

/**
 * A 2026-07-28 request, through the SDK's entry, strict: no 2025-era request reaches it. Its
 * default response mode answers with one JSON body unless a handler sends something before its
 * result, which none here does (`responseMode: "json"` would say so too, and warn each time).
 *
 * An entry of its own, as a 2025-era request gets a transport of its own, so that the entry's
 * `onerror` hears this request alone. It hears every request the SDK refuses as the client's
 * mistake (an unsupported revision, headers that contradict the body, a missing capability:
 * answered 4xx) and every failure of the SDK or of the factory (answered 500), with nothing in
 * the error to tell them apart. The answer does: what it reported for a request it answered 5xx
 * is logged; a refusal is the client's to read in its answer.
 */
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

/** A 2025-era request, on a fresh stateless transport that answers with JSON. */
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

/** Why a credential was refused, as the challenge says it (RFC 6750, RFC 9449). */
interface Refusal {
  error: "invalid_dpop_proof" | "invalid_token";
  message: string;
  /** The scheme challenged: DPoP's when the request or its token is DPoP's. */
  scheme: "Bearer" | "DPoP";
}

/**
 * 401 with a challenge. Bearer's (RFC 6750) names the protected resource metadata (RFC 9728) and
 * every scope an app may ask for: an MCP client signs in from there. Consent narrows what it
 * gets: the consent page starts at write, and admin only when the person picks it. DPoP's (RFC
 * 9449) names the proof algorithms the server verifies.
 */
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
 * Whether the request presents its OAuth token as the token's binding requires (RFC 9449): a
 * token bound to a DPoP key with the DPoP scheme and a fresh proof of that key, for this method
 * and URL and this token, used once (the auth database keeps each proof's id until it expires);
 * a token bound to none with the Bearer scheme. Null when it does; otherwise why not.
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

/**
 * The credential a request presents: an OAuth access token, or an API key or agent token (Bearer
 * only).
 */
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

/**
 * A POST's JSON-RPC body (one message or a batch), read once under the SDK's bound (4 MiB) and
 * parsed once: both eras' servers take it parsed, so nothing reads the request again. Otherwise
 * the refusal the SDK's transports give.
 */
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
 * Whether a body opens a connection, so its answer carries the instructions: `initialize`
 * (2025-era) or `server/discover` (2026-07-28). Not from `mcp-protocol-version`: the 2025 spec
 * requires it after `initialize` without ruling it out on it, and some clients (the Java SDK)
 * send it on every request.
 */
const opensConnection = (body: JSONValue) =>
  [body]
    .flat()
    .some(
      (message) =>
        isJSONRPCRequest(message) &&
        (message.method === "initialize" || message.method === "server/discover"),
    );

/**
 * Serves one `/api/mcp` request: authenticate the credential (an OAuth access token, an API key
 * or an agent token), count it against the credential's limit, read the body, then hand the POST to a fresh
 * stateless server of its protocol era. Failures inside a tool are tool errors, not HTTP errors.
 */
export const handleMcpRequest = async (request: Request): Promise<Response> => {
  const authorization = parseAccessTokenAuthorization(request.headers.get("authorization"));
  if (!authorization || authorization.scheme === "Unknown") {
    return unauthorized(NO_CREDENTIAL, null);
  }
  const authenticated = await authenticate(request, authorization);
  if (!authenticated.ok) {
    return unauthorized(authenticated.message, authenticated);
  }
  const { principal } = authenticated;
  if (request.method !== "POST") {
    return jsonRpcError(405, "This MCP server is stateless: send JSON-RPC requests with POST.", {
      headers: { allow: "POST" },
    });
  }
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
