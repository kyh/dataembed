/**
 * The MCP server for bring-your-own agents (Claude, ChatGPT, Claude Code, Cursor, custom ones):
 * every agent tool of the contract (`agent-tools/registry.ts`), the same ones the built-in
 * copilot has, over stateless Streamable HTTP at `/api/mcp`.
 *
 * Each POST authenticates its credential — an app connected over OAuth (`Bearer deo_…`, or
 * `DPoP deo_…` with a proof of the key a token is bound to, RFC 9449) or a workspace API key
 * (`Bearer de_…`) — counts against the credential's request limit, and gets a fresh server
 * listing the tools the credential may call: its person's role now and its scopes. A request
 * without a valid credential gets 401 with a Bearer challenge naming the protected resource
 * metadata, which is how an MCP client finds where to sign in (a DPoP challenge when the request
 * or its token is DPoP's). Tool definitions are built once at module load; a call goes through
 * the app router as the credential (`callAgentTool`), so it is authorized, validated and
 * recorded under the credential's name exactly as on `/api/v1`. There are no MCP sessions and
 * no server-to-client stream: POST carries JSON-RPC and is answered with JSON; GET and DELETE
 * are 405.
 */
import type { CallToolResult, ListToolsResult } from "@modelcontextprotocol/sdk/types.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
// The low-level server: the tools are listed from definitions built once, not registered per
// request (`McpServer.registerTool` would convert every schema again on each tools/list).
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { AccessTokenAuthorization } from "better-auth/oauth2";
import {
  createDpopReplayStore,
  DPOP_SIGNING_ALGORITHMS,
  enforceDpopBinding,
  isDpopBindingError,
  parseAccessTokenAuthorization,
} from "better-auth/oauth2";
import { z } from "zod";

import type { AgentPrincipal } from "../agent-tools/call";
import { callAgentTool } from "../agent-tools/call";
import type { AgentTool, AgentToolCaller } from "../agent-tools/registry";
import { agentToolsFor, findAgentTool } from "../agent-tools/registry";
import { authenticateApiKey, isApiKeyToken } from "../api-keys/api-key-auth";
import { getAuth } from "../auth/auth";
import {
  authenticateOAuthToken,
  isOAuthToken,
  MCP_RESOURCE,
  MCP_RESOURCE_METADATA_URL,
  OAUTH_SCOPES,
} from "../oauth/oauth-auth";
import { countCredentialRequest, RATE_LIMITS } from "../rate-limit";
import { apiKeyWorkspace, oauthWorkspace } from "../workspace/resolve-workspace";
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

const listedTool = (tool: AgentTool): ListToolsResult["tools"][number] => ({
  annotations: tool.annotations,
  description: tool.modelDescription,
  inputSchema: tool.inputJsonSchema,
  name: tool.name,
  title: tool.summary,
});

/** The credentials MCP takes: a workspace API key, or an app connected over OAuth. */
export type McpPrincipal = Extract<AgentPrincipal, { kind: "api_key" | "oauth" }>;

/** Who an MCP request acts as, once its credential is verified. */
export interface McpCaller {
  /** The origin the request came in on: record and invitation links point at it. */
  origin: string;
  principal: McpPrincipal;
}

/** The workspace a credential acts in, as the router resolves it. */
const workspaceOf = (principal: McpPrincipal): WorkspaceContext =>
  principal.kind === "api_key" ? apiKeyWorkspace(principal.key) : oauthWorkspace(principal.grant);

/** Whom a credential's tool list is for: its person's role now, and its scopes. */
const toolCallerOf = (principal: McpPrincipal): AgentToolCaller =>
  principal.kind === "api_key"
    ? { role: principal.key.creatorRole, scopes: principal.key.scopes }
    : { role: principal.grant.role, scopes: principal.grant.scopes };

/** The credential's own id: what its request limit counts. */
const credentialIdOf = (principal: McpPrincipal) =>
  principal.kind === "api_key" ? principal.key.id : principal.grant.consentId;

/**
 * A server for one request of `caller`: its tools, and — for an `initialize` — the instructions
 * generated for it (`instructions`).
 */
export const createMcpServer = ({ origin, principal }: McpCaller, instructions?: string) => {
  const tools = agentToolsFor(toolCallerOf(principal));
  const server = new Server(
    { name: MCP_SERVER_NAME, title: "dataembed CRM", version: MCP_SERVER_VERSION },
    { capabilities: { tools: { listChanged: false } }, instructions },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: tools.map(listedTool) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    // A tool this caller isn't listed goes to the router all the same, which says what it lacks.
    const tool = findAgentTool(params.name);
    if (!tool) {
      return errorResult(`There is no tool named ${params.name}.`);
    }
    const args = jsonObjectSchema.safeParse(params.arguments ?? {});
    if (!args.success) {
      return errorResult(`The arguments of ${params.name} must be a JSON object.`);
    }
    const outcome = await callAgentTool(principal, tool, args.data, origin);
    return outcome.ok ? textResult(JSON.stringify(outcome.value)) : errorResult(outcome.message);
  });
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
 * gets; the admin scopes stay unticked unless the person allows them. DPoP's (RFC 9449) names the
 * proof algorithms the server verifies.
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
  return jsonRpcError(401, message, { "www-authenticate": challenge });
};

const NO_CREDENTIAL =
  "Sign in: add this server's URL to your MCP client and connect it (OAuth), or send a dataembed API key: Authorization: Bearer de_… (Settings → AI & agents).";

type Authenticated = { ok: true; principal: McpPrincipal } | ({ ok: false } & Refusal);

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

/** The credential a request presents: an OAuth access token or an API key (Bearer only). */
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
  return invalidToken("That isn't a dataembed access token or API key.", authorization);
};

const initializeMessage = z.object({ method: z.literal("initialize") });

/** Whether a JSON-RPC body (one message or a batch) initializes the connection. */
const initializes = async (request: Request) => {
  try {
    const body: unknown = await request.clone().json();
    const messages = Array.isArray(body) ? body : [body];
    return messages.some((message) => initializeMessage.safeParse(message).success);
  } catch {
    return false;
  }
};

/**
 * Serves one `/api/mcp` request: authenticate the credential (an OAuth access token or an API
 * key), count it against the credential's limit, then hand POSTs to a fresh stateless server.
 * Failures inside a tool are tool errors, not HTTP errors.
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
      allow: "POST",
    });
  }
  if (!(await countCredentialRequest(credentialIdOf(principal)))) {
    return jsonRpcError(429, RATE_LIMITS.credential.message, { "retry-after": "60" });
  }
  const instructions = (await initializes(request))
    ? await mcpInstructions(workspaceOf(principal))
    : undefined;
  const server = createMcpServer({ origin: new URL(request.url).origin, principal }, instructions);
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
