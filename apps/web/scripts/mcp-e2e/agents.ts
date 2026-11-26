import assert from "node:assert/strict";

import type { DpopSession, OAuthClientProvider } from "@modelcontextprotocol/client";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pendingApprovalData } from "@repo/contract/approval/approval-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { jsonFromText } from "@repo/contract/value/value-text";
import { z } from "zod";

import { e2eFetch } from "./client-address";

/** The tools some e2e agent called while it could reach them. */
export const calledTools = new Set<string>();

/**
 * `modern` probes for the 2026-07-28 revision (`server/discover`); `legacy` runs the 2025
 * `initialize` handshake, as most clients and the SDK's default do.
 */
export type Era = "legacy" | "modern";

interface ToolOutcome {
  /** The approval a held call waits as, from its structured content. */
  approval: string | null;
  isError: boolean;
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

const toolIndexSchema = z.object({ tools: z.array(z.object({ name: z.string() })) });

const mcpUrl = (origin: string) => new URL(`${origin}/api/mcp`);

export const connectAgent = async (
  origin: string,
  label: string,
  credential: { bearer: string } | { provider: OAuthClientProvider },
  era: Era = "modern",
) => {
  const transport = new StreamableHTTPClientTransport(mcpUrl(origin), {
    authProvider:
      "bearer" in credential
        ? { token: async () => await Promise.resolve(credential.bearer) }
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
    const { tools: up } = await client.listTools();

    const index = textContentSchema.parse(
      await client.callTool({ arguments: {}, name: "tools_search" }),
    );

    const { tools } = toolIndexSchema.parse(
      jsonFromText(index.content.map((part) => part.text).join("")),
    );

    listed = new Set(tools.map((tool) => tool.name));
    const known = listed;
    assert.deepEqual(
      up.map((tool) => tool.name).filter((name) => !known.has(name)),
      ["tools_search", "tools_call"],
      `${label} lists only tools it reaches, then the two that find and call the rest`,
    );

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

      return {
        approval: pendingApprovalData.safeParse(result.structuredContent).data?.approval.id ?? null,
        isError: parsed.isError === true,
        json: jsonFromText(text) ?? null,
        text,
      };
    },
    close: async () => {
      await client.close();
    },
    label,
    toolNames,
  } satisfies Agent;
};

export const callOk = async (agent: Agent, name: string, args: JsonObject = {}) => {
  const outcome = await agent.call(name, args);
  assert.equal(outcome.isError, false, `${agent.label} ${name} failed: ${outcome.text}`);

  return outcome.json;
};

export const callFails = async (agent: Agent, name: string, args: JsonObject, pattern: RegExp) => {
  const outcome = await agent.call(name, args);
  assert.equal(outcome.isError, true, `${agent.label} ${name} should have failed: ${outcome.text}`);
  assert.match(outcome.text, pattern, `${agent.label} ${name}`);

  return outcome.text;
};

/** A 2025-era `initialize`'s status (401 once revoked); with `dpop`, a fresh proof of its key. */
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

export const v1 = async (origin: string, bearer: string, procedure: string, input: JsonObject) => {
  const response = await e2eFetch(`${origin}/api/v1/${procedure}`, {
    body: JSON.stringify(input),
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    method: "POST",
  });

  const body = jsonValueSchema.parse(await response.json());

  return { body, error: v1ErrorSchema.safeParse(body).data ?? null, status: response.status };
};
