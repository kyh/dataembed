import type { CallToolResult, JSONValue } from "@modelcontextprotocol/server";
import {
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
  isJsonContentType,
  isJSONRPCRequest,
  isLegacyRequest,
  PARSE_ERROR,
  readRequestBody,
  Server,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import type { AccessTokenAuthorization } from "better-auth/oauth2";
import {
  createDpopReplayStore,
  DPOP_SIGNING_ALGORITHMS,
  enforceDpopBinding,
  isDpopBindingError,
  parseAccessTokenAuthorization,
} from "better-auth/oauth2";

import type { AgentCallOutcome } from "../agent-tools/call-outcome.ts";
import { failureText } from "../agent-tools/call-outcome.ts";
import { callAgentTool } from "../agent-tools/call.ts";
import type { AgentTool } from "../agent-tools/registry.ts";
import { agentToolsFor, findAgentTool, listedTool } from "../agent-tools/registry.ts";
import { authenticateApiKey, isApiKeyToken } from "../api-key/api-key-auth.ts";
import { getAuth } from "../auth/auth.ts";
import {
  authenticateOAuthToken,
  isOAuthToken,
  MCP_RESOURCE,
  MCP_RESOURCE_METADATA_URL,
  OAUTH_SCOPES,
} from "../connected-app/connected-app-auth.ts";
import type { CredentialPrincipal } from "../orpc-context.ts";
import { findWorkspaceProfile } from "../plugin/workspace-plugins.ts";
import { countRateLimit, RATE_LIMITS } from "../rate-limit.ts";
import { sessionSkillsFor } from "../skill/skill-catalog.ts";
import type { Skill } from "../skill/skills.ts";
import type { CredentialWorkspace } from "../workspace/workspace-context.ts";
import { credentialWorkspace } from "../workspace/workspace-context.ts";
import {
  approvalAskedFor,
  approvalStateVerifier,
  askToApprove,
  outcomeOfApproval,
} from "./approval-elicitation.ts";
import { agentInstructions } from "./instructions.ts";
import { registerSkills, SKILLS_TOOL, skillsToolResult } from "./skills.ts";
import {
  CALL_TOOL,
  META_TOOLS,
  namedCall,
  SEARCH_TOOL,
  searchTools,
  toolCallOf,
} from "./tool-search.ts";

export const MCP_SERVER_NAME = "dataembed";
const MCP_SERVER_VERSION = "1.0.0";
const MCP_SERVER_WEBSITE = "https://www.dataembed.com";

const pngIcon = (file: string, size: string) => ({
  mimeType: "image/png",
  sizes: [size],
  src: `${MCP_SERVER_WEBSITE}/favicon/${file}`,
});

const MCP_SERVER_ICONS = [
  pngIcon("favicon-96x96.png", "96x96"),
  pngIcon("web-app-manifest-192x192.png", "192x192"),
  pngIcon("web-app-manifest-512x512.png", "512x512"),
];

const REALM = "dataembed";

const textResult = (text: string) =>
  ({ content: [{ text, type: "text" }] }) satisfies CallToolResult;

const errorResult = (message: string) =>
  ({
    content: [{ text: message, type: "text" }],
    isError: true,
  }) satisfies CallToolResult;

const toolResultOf = (outcome: AgentCallOutcome) => {
  switch (outcome.kind) {
    case "ran": {
      return textResult(outcome.text);
    }

    case "held": {
      return { ...errorResult(outcome.text), structuredContent: { approval: outcome.approval } };
    }

    case "failed": {
      return outcome.guidance === undefined
        ? errorResult(outcome.text)
        : {
            ...errorResult(failureText(outcome)),
            structuredContent: { guidance: outcome.guidance },
          };
    }

    default: {
      const exhaustive: never = outcome;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const requestsIn = (body: JSONValue) =>
  Math.max(1, [body].flat().filter((message) => isJSONRPCRequest(message)).length);

const limitRefusing = async (workspace: CredentialWorkspace, body: JSONValue) =>
  (await countRateLimit(
    RATE_LIMITS.credential,
    { credential: workspace.actor.id },
    requestsIn(body),
  ))
    ? null
    : RATE_LIMITS.credential;

interface Serving {
  instructions: string | undefined;
  origin: string;
  principal: CredentialPrincipal;
  skills: readonly Skill[];
  tools: readonly AgentTool[];
}

const createMcpServer = ({ instructions, origin, principal, skills, tools }: Serving) => {
  // oxlint-disable-next-line typescript/no-deprecated -- the low-level Server, which the SDK keeps for what McpServer doesn't do: our own capabilities (the skills extension) and request handlers
  const server = new Server(
    {
      icons: MCP_SERVER_ICONS,
      name: MCP_SERVER_NAME,
      title: "dataembed CRM",
      version: MCP_SERVER_VERSION,
      websiteUrl: MCP_SERVER_WEBSITE,
    },
    {
      capabilities: { tools: { listChanged: false } },
      instructions,
      requestState: { verify: approvalStateVerifier(principal) },
    },
  );

  server.setRequestHandler("tools/list", () => ({
    tools: [...tools.filter((tool) => tool.listed).map(listedTool), ...META_TOOLS],
  }));
  server.setRequestHandler("tools/call", async ({ params }, ctx) => {
    const args = params.arguments ?? {};

    if (params.name === SEARCH_TOOL) {
      const found = searchTools(tools, args);

      return found.ok ? textResult(found.text) : errorResult(found.text);
    }

    const call = params.name === CALL_TOOL ? toolCallOf(args) : namedCall(params.name, args);

    if (!call.success) {
      return errorResult(
        `Invalid input for ${CALL_TOOL}: name the tool, and give its input as an object.`,
      );
    }

    const { input, name } = call.data;

    if (name === SKILLS_TOOL) {
      return skillsToolResult(skills, input);
    }

    const tool = findAgentTool(name);

    if (!tool) {
      return errorResult(
        `There is no tool named ${name}. ${SEARCH_TOOL} finds the tools there are.`,
      );
    }

    const asking = { ctx, origin, principal, toolName: name };
    const askedFor = approvalAskedFor(asking);

    if (askedFor !== null) {
      return toolResultOf(await outcomeOfApproval(asking, askedFor));
    }

    const outcome = await callAgentTool(principal, tool, input, origin);

    return (await askToApprove(asking, outcome)) ?? toolResultOf(outcome);
  });

  registerSkills(server, skills);

  return server;
};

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

const quotable = (text: string) => text.replaceAll(/[^\u0020-\u007E]|["\\]/gu, "");

interface Refusal {
  error: "invalid_dpop_proof" | "invalid_token";
  message: string;
  scheme: "Bearer" | "DPoP";
}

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

type Authenticated = { ok: true; principal: CredentialPrincipal } | ({ ok: false } & Refusal);

const invalidToken = (message: string, { scheme }: AccessTokenAuthorization) =>
  ({
    error: "invalid_token",
    message,
    ok: false,
    scheme: scheme === "DPoP" ? "DPoP" : "Bearer",
  }) satisfies Authenticated;

const dpopRefusal = async (
  request: Request,
  authorization: AccessTokenAuthorization,
  dpopKey: string | null,
) => {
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

    return { error: error.code, message: error.message, scheme: "DPoP" } satisfies Refusal | null;
  }
};

const authenticate = async (request: Request, authorization: AccessTokenAuthorization) => {
  const { scheme, token } = authorization;

  if (isOAuthToken(token)) {
    const result = await authenticateOAuthToken(token);

    if (!result.ok) {
      return invalidToken(result.message, authorization);
    }

    const refusal = await dpopRefusal(request, authorization, result.dpopKey);

    return (
      refusal
        ? { ok: false, ...refusal }
        : { ok: true, principal: { grant: result.grant, kind: "connected_app" } }
    ) satisfies Authenticated;
  }

  if (isApiKeyToken(token)) {
    if (scheme !== "Bearer") {
      return invalidToken("An API key is sent as Authorization: Bearer de_….", authorization);
    }

    const result = await authenticateApiKey(token);

    return (
      result.ok
        ? { ok: true, principal: { key: result.key, kind: "api_key" } }
        : invalidToken(result.message, authorization)
    ) satisfies Authenticated;
  }

  return invalidToken("That isn't a dataembed access token or API key.", authorization);
};

const readJsonRpcBody: (
  request: Request,
) => Promise<{ body: JSONValue } | { refusal: Response }> = async (request: Request) => {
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

    const body: JSONValue = jsonValueSchema.parse(JSON.parse(read.text));

    return { body };
  } catch {
    return { refusal: jsonRpcError(400, "Parse error: Invalid JSON", { code: PARSE_ERROR }) };
  }
};

const opensConnection = (body: JSONValue) =>
  [body]
    .flat()
    .some(
      (message) =>
        isJSONRPCRequest(message) &&
        (message.method === "initialize" || message.method === "server/discover"),
    );

export const handleMcpRequest: (request: Request) => Promise<Response> = async (
  request: Request,
) => {
  const authorization = parseAccessTokenAuthorization(request.headers.get("authorization"));

  if (!authorization || authorization.scheme === "Unknown") {
    return unauthorized(NO_CREDENTIAL, null);
  }

  const authenticated = await authenticate(request, authorization);

  if (!authenticated.ok) {
    return unauthorized(authenticated.message, authenticated);
  }

  if (request.method !== "POST") {
    return jsonRpcError(405, "This MCP server is stateless: send JSON-RPC requests with POST.", {
      headers: { allow: "POST" },
    });
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return jsonRpcError(415, "Unsupported Media Type: Content-Type must be application/json");
  }

  const read = await readJsonRpcBody(request);

  if ("refusal" in read) {
    return read.refusal;
  }

  const { body } = read;
  const { principal } = authenticated;
  const workspace = credentialWorkspace(principal);
  const limited = await limitRefusing(workspace, body);

  if (limited) {
    return jsonRpcError(429, limited.message, { headers: { "retry-after": "60" } });
  }

  const profile = new URL(request.url).searchParams.get("profile");
  const opening = opensConnection(body);

  if (opening && profile !== null && (await findWorkspaceProfile(workspace, profile)) === null) {
    return jsonRpcError(
      400,
      `No profile is named ${profile}: a profile is <pluginId>/<id>, as plugins_list gives it.`,
    );
  }

  const skills = await sessionSkillsFor(workspace);

  const serving: Serving = {
    instructions: opening ? await agentInstructions(workspace, { profile, skills }) : undefined,
    origin: new URL(request.url).origin,
    principal,
    skills,
    tools: agentToolsFor(workspace),
  };

  return (await isLegacyRequest(request, body))
    ? await serveLegacy(request, body, serving)
    : await serveModern(request, body, serving);
};
