/**
 * The e2e's agents: MCP clients (`@modelcontextprotocol/client`, Streamable HTTP) connected with
 * an API key or an OAuth access token, in either protocol era, plain HTTP for `/api/v1`, and a
 * record of every tool any of them called, so the run can prove it called every tool there is.
 */
import assert from "node:assert/strict";

import type { DpopSession, OAuthClientProvider } from "@modelcontextprotocol/client";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { e2eFetch } from "./client-address";

/** The tools some e2e agent called while they were on its list. */
export const calledTools = new Set<string>();

/**
 * The protocol era an agent connects in: `modern` probes for the 2026-07-28 revision
 * (`server/discover`), as a client that opts in does; `legacy` runs the 2025 `initialize`
 * handshake, as most clients do today and the SDK's client does by default.
 */
export type Era = "legacy" | "modern";

interface ToolOutcome {
  isError: boolean;
  /** The result's JSON, or null when its text isn't JSON (an error message). */
  json: JsonValue;
  text: string;
}

export interface Agent {
  call: (name: string, args?: JsonObject) => Promise<ToolOutcome>;
  close: () => Promise<void>;
  label: string;
  toolNames: () => Promise<string[]>;
}

const textContentSchema = z.object({
  content: z.array(z.object({ text: z.string(), type: z.literal("text") })).min(1),
  isError: z.boolean().optional(),
});

/** A tool result's text as JSON, or null when it is a plain message. */
const parseJson = (text: string) => {
  try {
    return jsonValueSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
};

const mcpUrl = (origin: string) => new URL(`${origin}/api/mcp`);

/** Connects an MCP client in `era` with a bearer (`de_…` key) or an OAuth provider. */
export const connectAgent = async (
  origin: string,
  label: string,
  credential: { bearer: string } | { provider: OAuthClientProvider },
  era: Era = "modern",
): Promise<Agent> => {
  const transport = new StreamableHTTPClientTransport(mcpUrl(origin), {
    authProvider:
      "bearer" in credential
        ? { token: () => Promise.resolve(credential.bearer) }
        : credential.provider,
    fetch: e2eFetch,
  });
  const client = new Client(
    { name: `dataembed-e2e (${label})`, version: "1.0.0" },
    era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  await client.connect(transport);
  assert.equal(client.getProtocolEra(), era, `${label} connects in the ${era} era`);
  let listed: Set<string> | null = null;
  const toolNames = async () => {
    const { tools } = await client.listTools();
    listed = new Set(tools.map((tool) => tool.name));
    return [...listed].toSorted();
  };
  return {
    call: async (name, args = {}) => {
      const known = listed ?? new Set(await toolNames());
      const result = await client.callTool({ arguments: args, name });
      const parsed = textContentSchema.parse(result);
      const text = parsed.content.map((part) => part.text).join("\n");
      if (known.has(name)) {
        calledTools.add(name);
      }
      return { isError: parsed.isError === true, json: parseJson(text), text };
    },
    close: () => client.close(),
    label,
    toolNames,
  };
};

/** A tool call that must succeed; its JSON result. */
export const callOk = async (
  agent: Agent,
  name: string,
  args: JsonObject = {},
): Promise<JsonValue> => {
  const outcome = await agent.call(name, args);
  assert.equal(outcome.isError, false, `${agent.label} ${name} failed: ${outcome.text}`);
  return outcome.json;
};

/** A tool call that must fail with a message matching `pattern`; the message. */
export const callFails = async (
  agent: Agent,
  name: string,
  args: JsonObject,
  pattern: RegExp,
): Promise<string> => {
  const outcome = await agent.call(name, args);
  assert.equal(outcome.isError, true, `${agent.label} ${name} should have failed: ${outcome.text}`);
  assert.match(outcome.text, pattern, `${agent.label} ${name}`);
  return outcome.text;
};

/**
 * The HTTP status `/api/mcp` answers a 2025-era `initialize` with (401 once the credential is
 * revoked): a bearer's, or a DPoP-bound token's with a fresh proof of `dpop`'s key.
 */
export const mcpStatus = async (origin: string, token: string, dpop?: DpopSession) => {
  const url = mcpUrl(origin);
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    authorization: `${dpop ? "DPoP" : "Bearer"} ${token}`,
    "content-type": "application/json",
  });
  if (dpop) {
    headers.set("dpop", await dpop.buildProof({ accessToken: token, htm: "POST", htu: url }));
  }
  const response = await e2eFetch(url, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {
        capabilities: {},
        clientInfo: { name: "dataembed-e2e", version: "1.0.0" },
        protocolVersion: "2025-06-18",
      },
    }),
    headers,
    method: "POST",
  });
  await response.body?.cancel();
  return response.status;
};

const v1ErrorSchema = z.object({ code: z.string(), message: z.string() });

/** A `/api/v1` call with a key: its status and, for an error, the code and message. */
export const v1 = async (origin: string, bearer: string, procedure: string, input: JsonObject) => {
  const response = await e2eFetch(`${origin}/api/v1/${procedure}`, {
    body: JSON.stringify(input),
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    method: "POST",
  });
  const body = jsonValueSchema.parse(await response.json());
  return { body, error: v1ErrorSchema.safeParse(body).data ?? null, status: response.status };
};
