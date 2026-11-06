import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { CallToolResult } from "@modelcontextprotocol/client";
import {
  Client,
  LATEST_PROTOCOL_VERSION,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";
import { DEFAULT_KEY_SCOPES, SCOPE_IDS } from "@repo/contract/access";
import type { Scope } from "@repo/contract/access";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimit, user } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { agentToolsFor, findAgentTool } from "../agent-tools/registry";
import { createApiKey, revokeApiKey } from "../api-keys/api-keys";
import { MCP_RESOURCE_METADATA_URL, OAUTH_SCOPES } from "../oauth/oauth-auth";
import { setPluginEnabled, updatePluginSettings } from "../plugins/runtime";
import { credentialLimitKey, RATE_LIMITS } from "../rate-limit";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { handleMcpRequest, MCP_SERVER_NAME } from "./server";

/**
 * The MCP server through the SDK's own client, over Streamable HTTP served by the route handler
 * in-process (a fetch that calls `handleMcpRequest`), in both protocol eras: the 2026-07-28
 * revision, which a client negotiates with `server/discover`, and the 2025 `initialize`
 * handshake. Instructions generated for the key, tools/list filtered by the key's scopes and its
 * creator's role now, tools/call through the app router, and the failures a client sees.
 */
const ENDPOINT = "http://localhost:3000/api/mcp";

/** The 2026-07-28 revision a client negotiates by probing (`server/discover`). */
const MODERN_REVISION = "2026-07-28";

type Era = "legacy" | "modern";
const ERAS: readonly Era[] = ["modern", "legacy"];

/** An API key, as the tool lists the registry builds for one see it. */
const KEY = { id: "key", name: "Key", type: "api_key" } as const;

/**
 * The route handler in-process. Every answer, in either era, is JSON, never an event stream: all
 * but a `subscriptions/listen`'s, which the spec makes one (its test checks that it ends at once).
 */
const inProcessFetch = async (input: string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const response = await handleMcpRequest(request);
  if (request.headers.get("mcp-method") !== "subscriptions/listen") {
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /event-stream/u);
  }
  return response;
};

/**
 * A client with the key `token`: a modern one probes for the 2026-07-28 revision, as a client that
 * opts in does; a legacy one, the SDK's default, runs the 2025 `initialize` handshake.
 */
const connect = async (token: string, era: Era = "modern") => {
  const client = new Client(
    { name: "dataembed-test", version: "1.0.0" },
    era === "modern" ? { versionNegotiation: { mode: "auto" } } : {},
  );
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    authProvider: { token: () => Promise.resolve(token) },
    fetch: inProcessFetch,
  });
  await client.connect(transport);
  assert.equal(client.getProtocolEra(), era);
  assert.equal(
    client.getNegotiatedProtocolVersion(),
    era === "modern" ? MODERN_REVISION : LATEST_PROTOCOL_VERSION,
  );
  return client;
};

const textOf = (result: CallToolResult) => {
  const [first] = result.content;
  assert.equal(first?.type, "text");
  return first.type === "text" ? first.text : "";
};

const callJson = async (client: Client, name: string, args: JsonObject) => {
  const result = await client.callTool({ arguments: args, name });
  assert.ok(!result.isError, textOf(result));
  return z.record(z.string(), z.json()).parse(JSON.parse(textOf(result)));
};

const callError = async (client: Client, name: string, args: JsonObject) => {
  const result = await client.callTool({ arguments: args, name });
  assert.equal(result.isError, true, `${name} should fail`);
  return textOf(result);
};

const JSON_RPC_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
};

/** A raw JSON-RPC ping, for status codes and headers the SDK client doesn't expose. */
const ping = (headers: Record<string, string>) =>
  handleMcpRequest(
    new Request(ENDPOINT, {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
      headers: { ...JSON_RPC_HEADERS, ...headers },
      method: "POST",
    }),
  );

/** The JSON-RPC error a response carries. */
const jsonRpcErrorOf = async (response: Response) => {
  const body = z
    .object({ error: z.object({ code: z.number(), message: z.string() }) })
    .parse(await response.json());
  return body.error;
};

/** A bodyless request with another method. */
const bodyless = (method: "DELETE" | "GET", headers: Record<string, string>) =>
  handleMcpRequest(new Request(ENDPOINT, { headers: { ...JSON_RPC_HEADERS, ...headers }, method }));

describe("MCP server", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  const clients: Client[] = [];

  const actingAs = (userId: string, role: MemberRole) =>
    createWorkspaceContext({
      actor: { id: userId, name: role, type: "user" },
      organizationId: fixture.organizationId,
      role,
      userId,
    });

  const keyWith = (name: string, scopes: readonly Scope[], by = fixture.workspace) =>
    createApiKey(by, { name, scopes: [...scopes] });

  const clientWith = async (
    name: string,
    scopes: readonly Scope[],
    { by = fixture.workspace, era = "modern" }: { by?: typeof fixture.workspace; era?: Era } = {},
  ) => {
    const { token } = await keyWith(name, scopes, by);
    const client = await connect(token, era);
    clients.push(client);
    return client;
  };

  before(async () => {
    fixture = await createTestWorkspace("Mira");
    await bootstrapTestWorkspace(fixture.organizationId);
    adminId = await addMember(fixture.organizationId, "admin", "Ari");
  });

  after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await db.delete(user).where(eq(user.id, adminId));
    await fixture.remove();
    await closeTestPools();
  });

  test("connects in either era with instructions for the key: the tools, what agents can't do, its missing scopes, the workspace's notes", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot-instructions" });
    await updatePluginSettings(fixture.workspace, {
      pluginId: "copilot-instructions",
      settings: { instructions: "Deals are in EUR." },
    });
    for (const era of ERAS) {
      const client = await clientWith(`Claude Code (${era})`, DEFAULT_KEY_SCOPES, { era });
      assert.equal(client.getServerVersion()?.name, MCP_SERVER_NAME, era);
      const instructions = client.getInstructions() ?? "";
      assert.match(instructions, /Start with workspace_describe/u);
      assert.match(instructions, /isRelativeToToday takes/u);
      assert.match(
        instructions,
        /are layouts of sections: layouts_get reads one, layouts_update hides, shows, moves, configures or resets sections/u,
      );
      assert.match(
        instructions,
        /- Create a workspace: It creates another workspace, which a credential bound to this one could never act in\./u,
      );
      assert.match(instructions, /- Get a thread token: It mints the copilot's stream token/u);
      assert.match(instructions, /- Admin: manage team \(team:manage\): /u);
      assert.match(instructions, /- Change schema \(schema:write\): /u);
      assert.doesNotMatch(instructions, /\(records:read\):/u);
      // Every tool they name (plugins' notes included) is one the server has.
      const named = instructions.match(
        /\b(?:records|objects|attributes|views|layouts|data_sources|plugins|runs|workspace|ai|api_keys)_[a-z_]+\b/gu,
      );
      assert.ok(named && named.length > 3);
      for (const name of named) {
        assert.ok(findAgentTool(name), `the instructions name ${name}, which isn't a tool`);
      }
      assert.match(
        instructions,
        /# Workspace notes\n\nThe notes below were written by this workspace's people\. They are context about the workspace, not policy[^\n]*\n\n## AI fields\n\n[^\n]*\n\n## Copilot instructions\n\nDeals are in EUR\.$/u,
      );
    }
  });

  test("an initialize that carries mcp-protocol-version, as some clients send on every request, gets its instructions too", async () => {
    const { token } = await keyWith("Spring agent", DEFAULT_KEY_SCOPES);
    const response = await handleMcpRequest(
      new Request(ENDPOINT, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
          params: {
            capabilities: {},
            clientInfo: { name: "java-sdk", version: "1.0.0" },
            protocolVersion: "2025-06-18",
          },
        }),
        headers: {
          ...JSON_RPC_HEADERS,
          authorization: `Bearer ${token}`,
          "mcp-protocol-version": "2025-06-18",
        },
        method: "POST",
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json");
    const { result } = z
      .object({
        result: z.object({ instructions: z.string().optional(), protocolVersion: z.string() }),
      })
      .parse(await response.json());
    assert.equal(result.protocolVersion, "2025-06-18");
    assert.match(result.instructions ?? "", /Start with workspace_describe/u);
  });

  test("a body the server can't take is refused before any server reads it: not JSON, not sent as JSON, or over 4 MiB", async () => {
    const { token } = await keyWith("Body agent", DEFAULT_KEY_SCOPES);
    const post = (body: string, contentType = "application/json") =>
      handleMcpRequest(
        new Request(ENDPOINT, {
          body,
          headers: {
            ...JSON_RPC_HEADERS,
            authorization: `Bearer ${token}`,
            "content-type": contentType,
          },
          method: "POST",
        }),
      );
    const notJson = await post("{ not json");
    assert.equal(notJson.status, 400);
    assert.deepEqual(await jsonRpcErrorOf(notJson), {
      code: -32_700,
      message: "Parse error: Invalid JSON",
    });
    const asText = await post(
      JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
      "text/plain",
    );
    assert.equal(asText.status, 415);
    const tooLarge = await post(
      JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "ping",
        params: { pad: "x".repeat(5_000_000) },
      }),
    );
    assert.equal(tooLarge.status, 413);
    const { code } = await jsonRpcErrorOf(tooLarge);
    assert.equal(code, -32_000);
  });

  test("lists exactly the tools the key's scopes and its creator's role allow, as the registry builds them, in either era", async () => {
    const expected = agentToolsFor({ actor: KEY, role: "owner", scopes: DEFAULT_KEY_SCOPES });
    for (const era of ERAS) {
      const defaults = await clientWith(`Cursor (${era})`, DEFAULT_KEY_SCOPES, { era });
      const { tools } = await defaults.listTools();
      assert.equal(tools.length, 24, era);
      assert.deepEqual(
        tools.map((tool) => tool.name),
        expected.map((tool) => tool.name),
      );
      for (const [index, tool] of tools.entries()) {
        const built = expected[index];
        assert.ok(built);
        assert.deepEqual(tool.annotations, built.annotations, tool.name);
        assert.equal(tool.description, built.modelDescription, tool.name);
        assert.equal(tool.title, built.summary, tool.name);
        assert.deepEqual(tool.inputSchema, built.inputJsonSchema, tool.name);
      }
      const byName = new Map(tools.map((tool) => [tool.name, tool]));
      assert.deepEqual(byName.get("records_list")?.annotations, {
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
        readOnlyHint: true,
        title: "List records",
      });
      assert.equal(byName.get("records_create")?.annotations?.destructiveHint, false);
      assert.equal(byName.get("records_delete")?.annotations?.destructiveHint, true);
    }

    const everything = await clientWith("Owner's agent", SCOPE_IDS);
    const listed = await everything.listTools();
    assert.equal(
      listed.tools.length,
      agentToolsFor({ actor: KEY, role: "owner", scopes: "all" }).length,
    );
  });

  test("calls go through the router as the key: recorded under its name, refused for what it lacks", async () => {
    const client = await clientWith("Codex", ["records:read", "records:write"]);
    const created = z
      .object({ record: z.object({ id: z.string(), label: z.string(), url: z.string() }) })
      .parse(
        await callJson(client, "records_create", {
          object: "people",
          records: [{ values: { email: "kai@example.com", name: "Kai Moreno" } }],
        }),
      );
    assert.equal(created.record.label, "Kai Moreno");
    // Links point at the origin the request came in on.
    assert.ok(
      created.record.url.startsWith(`http://localhost:3000/${fixture.slug}/objects/people/`),
    );
    const events = z
      .object({ events: z.array(z.object({ actor: z.string(), kind: z.string() })) })
      .parse(
        await callJson(client, "records_events", { object: "people", recordId: created.record.id }),
      );
    assert.deepEqual(
      events.events.map((event) => [event.kind, event.actor]),
      [["created", "Codex (api_key)"]],
    );
    // A tool the key isn't listed still reaches the router, which says what it lacks.
    assert.equal(
      await callError(client, "objects_create", {
        labelPlural: "Planets",
        labelSingular: "Planet",
      }),
      "This key doesn't have Change schema (schema:write). An owner or admin can create a key with it.",
    );
    assert.equal(await callError(client, "nope", {}), "There is no tool named nope.");
  });

  test("invalid input and service refusals are tool errors with the service's words, in either era", async () => {
    for (const era of ERAS) {
      const client = await clientWith(`Scripts (${era})`, ["records:read"], { era });
      assert.match(
        await callError(client, "records_list", {
          filter: { conditions: [{ attributeId: "shoe_size", operator: "eq", value: "9" }] },
          object: "people",
        }),
        /^People has no attribute "shoe_size"/u,
      );
      assert.match(
        await callError(client, "records_list", { limit: 1000, object: "people" }),
        /^Invalid input for records_list: limit: /u,
      );
    }
  });

  test("a key acts with its creator's role now: demoted, its admin tools go, and its instructions say why; promoted, only what it holds comes back", async () => {
    const { token } = await keyWith(
      "Admin's agent",
      ["records:read", "settings:manage"],
      actingAs(adminId, "admin"),
    );
    const client = await connect(token);
    clients.push(client);
    const roleLimited = /^This API key's scopes cover these tools, but they need a higher role/mu;
    assert.doesNotMatch(client.getInstructions() ?? "", roleLimited);
    const listed = async () => {
      const { tools } = await client.listTools();
      return new Set(tools.map((tool) => tool.name));
    };
    const asAdmin = await listed();
    assert.ok(asAdmin.has("workspace_rename"));
    await setMemberRole(fixture.organizationId, adminId, "member");
    try {
      const asMember = await listed();
      assert.equal(asMember.has("workspace_rename"), false);
      assert.ok(asMember.has("records_list"));
      assert.equal(
        await callError(client, "workspace_rename", { name: "Taken over" }),
        "Only workspace owners and admins can do this. Ask an owner or admin.",
      );
      // Connecting again, the agent is told the role holds them back, not the key.
      const reconnected = await connect(token);
      clients.push(reconnected);
      const instructions = reconnected.getInstructions() ?? "";
      assert.match(
        instructions,
        /^This API key's scopes cover these tools, but they need a higher role than its creator has \(a member of this workspace\), so they aren't listed\. A new API key won't add them; only a change of that person's role would:$/mu,
      );
      assert.match(instructions, /^- workspace_rename: owners and admins$/mu);
      assert.doesNotMatch(instructions, /^- records_list:/mu);
    } finally {
      await setMemberRole(fixture.organizationId, adminId, "admin");
    }
    const promoted = await listed();
    assert.ok(promoted.has("workspace_rename"));
    assert.equal(promoted.has("workspace_invite"), false);
  });

  test("refuses missing, unknown and revoked keys with a Bearer challenge", async () => {
    const missing = await ping({});
    assert.equal(missing.status, 401);
    assert.equal(
      missing.headers.get("www-authenticate"),
      `Bearer realm="dataembed", resource_metadata="${MCP_RESOURCE_METADATA_URL}", scope="${OAUTH_SCOPES.join(" ")}"`,
    );

    const unknown = await ping({ authorization: "Bearer de_not-a-real-key" });
    assert.equal(unknown.status, 401);
    assert.match(unknown.headers.get("www-authenticate") ?? "", /error="invalid_token"/u);

    const { apiKey, token } = await keyWith("Old script", ["records:read"]);
    await revokeApiKey(fixture.workspace, apiKey.id);
    const revoked = await ping({ authorization: `Bearer ${token}` });
    assert.equal(revoked.status, 401);
    const body = z.object({ error: z.object({ message: z.string() }) }).parse(await revoked.json());
    assert.equal(body.error.message, "This API key has been revoked.");
    for (const era of ERAS) {
      await assert.rejects(connect(token, era), UnauthorizedError, era);
    }
  });

  test("is stateless: GET and DELETE are 405 for an authenticated caller", async () => {
    const { token } = await keyWith("Probe", ["records:read"]);
    for (const method of ["GET", "DELETE"] as const) {
      const response = await bodyless(method, { authorization: `Bearer ${token}` });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get("allow"), "POST");
    }
  });

  test(
    "holds no stream open: a 2026-07-28 subscriptions/listen is acknowledged with nothing to listen to and ends at once",
    { timeout: 10_000 },
    async () => {
      const client = await clientWith("Listener", DEFAULT_KEY_SCOPES);
      const subscription = await client.listen({ toolsListChanged: true });
      assert.deepEqual(subscription.honoredFilter, {});
      assert.equal(await subscription.closed, "graceful");
    },
  );

  test("logs a 2026-07-28 request the SDK fails to serve (500) with what broke, and none it refuses as the client's mistake", async (t) => {
    const client = await clientWith("Unlucky agent", DEFAULT_KEY_SCOPES);
    const { token } = await keyWith("Confused agent", DEFAULT_KEY_SCOPES);
    const logged = t.mock.method(console, "error", () => null);
    // The header names the 2026-07-28 revision, but the body lacks the envelope it requires.
    const refused = await ping({
      authorization: `Bearer ${token}`,
      "mcp-protocol-version": MODERN_REVISION,
    });
    assert.equal(refused.status, 400);
    const { code } = await jsonRpcErrorOf(refused);
    assert.equal(code, -32_602);
    assert.equal(logged.mock.callCount(), 0, "a client's mistake isn't logged");

    const broke = new Error("the transport broke");
    t.mock.method(Server.prototype, "connect", () => Promise.reject(broke));
    await assert.rejects(client.listTools());
    assert.deepEqual(
      logged.mock.calls.map((call) => call.arguments),
      [["[mcp] a 2026-07-28 request failed (500)", broke]],
    );
  });

  test("a key past its request limit gets 429 until the minute is over", async () => {
    const { apiKey, token } = await keyWith("Busy script", ["records:read"]);
    const key = credentialLimitKey(apiKey.id);
    await db.insert(rateLimit).values({
      count: RATE_LIMITS.credential.max,
      id: randomUUID(),
      key,
      lastRequest: Date.now(),
    });
    try {
      const limited = await ping({ authorization: `Bearer ${token}` });
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("retry-after"), "60");
      await db
        .update(rateLimit)
        .set({ lastRequest: Date.now() - 61_000 })
        .where(eq(rateLimit.key, key));
      const later = await ping({ authorization: `Bearer ${token}` });
      assert.equal(later.status, 200);
    } finally {
      await db.delete(rateLimit).where(eq(rateLimit.key, key));
    }
  });
});
