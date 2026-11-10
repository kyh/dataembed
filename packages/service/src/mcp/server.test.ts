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
import { DEFAULT_KEY_SCOPE } from "@repo/contract/access";
import type { Scope } from "@repo/contract/access";
import type { AgentSessionKind } from "@repo/contract/agent/agent-schema";
import { pendingApprovalData } from "@repo/contract/approval/approval-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { member, rateLimit, user } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { AGENT_TOKEN_TTL_MS, mintAgentToken } from "../agent/agent-token";
import { approveApproval } from "../agent/approvals";
import { pendingApprovalIdIn } from "../agent-tools/call-outcome";
import { agentToolsFor, findAgentTool } from "../agent-tools/registry";
import { createApiKey, revokeApiKey } from "../api-keys/api-keys";
import { MCP_RESOURCE_METADATA_URL, OAUTH_SCOPES } from "../oauth/oauth-auth";
import { setPluginEnabled, updatePluginSettings } from "../plugins/runtime";
import { agentSessionLimitKey, credentialLimitKey, RATE_LIMITS } from "../rate-limit";
import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  connectSalesSample,
  closeTestPools,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { handleMcpRequest, MCP_SERVER_NAME } from "./server";

// Through the SDK's own client over in-process Streamable HTTP, in both protocol eras.
const ENDPOINT = "http://localhost:3000/api/mcp";

const MODERN_REVISION = "2026-07-28";

type Era = "legacy" | "modern";
const ERAS: readonly Era[] = ["modern", "legacy"];

const KEY = { id: "key", name: "Key", type: "api_key" } as const;

/** Every answer is JSON but a `subscriptions/listen`'s, which the spec makes an event stream. */
const inProcessFetch = async (input: string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const response = await handleMcpRequest(request);
  if (request.headers.get("mcp-method") !== "subscriptions/listen") {
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /event-stream/u);
  }
  return response;
};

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

/** A held call: a tool error whose text and structured content name the same approval. */
const callHeld = async (client: Client, name: string, args: JsonObject) => {
  const result = await client.callTool({ arguments: args, name });
  const text = textOf(result);
  assert.equal(result.isError, true, `${name} should wait for approval: ${text}`);
  const { approval } = pendingApprovalData.parse(result.structuredContent);
  assert.equal(pendingApprovalIdIn(text), approval.id);
  return { approval, text };
};

const JSON_RPC_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
};

/** Raw, for status codes and headers the SDK client doesn't expose. */
const ping = (headers: Record<string, string>) =>
  handleMcpRequest(
    new Request(ENDPOINT, {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "ping" }),
      headers: { ...JSON_RPC_HEADERS, ...headers },
      method: "POST",
    }),
  );

const jsonRpcErrorOf = async (response: Response) => {
  const body = z
    .object({ error: z.object({ code: z.number(), message: z.string() }) })
    .parse(await response.json());
  return body.error;
};

const refusalOf = async (token: string, scheme = "Bearer") => {
  const response = await ping({ authorization: `${scheme} ${token}` });
  assert.equal(response.status, 401);
  const body = z.object({ error: z.object({ message: z.string() }) }).parse(await response.json());
  return body.error.message;
};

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

  const keyWith = (name: string, scope: Scope, by = fixture.workspace) =>
    createApiKey(by, { name, scope });

  const clientWith = async (
    name: string,
    scope: Scope,
    { by = fixture.workspace, era = "modern" }: { by?: typeof fixture.workspace; era?: Era } = {},
  ) => {
    const { token } = await keyWith(name, scope, by);
    const client = await connect(token, era);
    clients.push(client);
    return client;
  };

  const sessionToken = async (userId: string, kind: AgentSessionKind = "thread") => {
    const agentSessionId = await createAgentSession(fixture.organizationId, userId, kind);
    const subject = { agentSessionId, organizationId: fixture.organizationId, userId };
    return { agentSessionId, token: mintAgentToken(subject) };
  };

  before(async () => {
    fixture = await createTestWorkspace("Mira");
    await connectSalesSample(fixture.organizationId);
    adminId = await addMember(fixture.organizationId, "admin", "Ari");
  });

  after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await db.delete(user).where(eq(user.id, adminId));
    await fixture.remove();
    await closeTestPools();
  });

  test("connects in either era with instructions for the key: the tools, what agents can't do, the scope above its own, the workspace's notes", async () => {
    await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot-instructions" });
    await updatePluginSettings(fixture.workspace, {
      pluginId: "copilot-instructions",
      settings: { instructions: "Deals are in EUR." },
    });
    for (const era of ERAS) {
      const client = await clientWith(`Claude Code (${era})`, DEFAULT_KEY_SCOPE, { era });
      assert.equal(client.getServerVersion()?.name, MCP_SERVER_NAME, era);
      const instructions = client.getInstructions() ?? "";
      assert.match(instructions, /Start with workspace_describe/u);
      assert.match(instructions, /isRelativeToToday takes/u);
      assert.match(
        instructions,
        /views_update and layouts_update change a view or a page's sections \([^)]*\) for the person you act for only/u,
      );
      assert.match(instructions, /dryRun: true first/u);
      assert.match(instructions, /it fails saying it hasn't run and waits for an owner or admin/u);
      assert.match(instructions, /from a manifest following plugins_manifest_schema/u);
      assert.match(
        instructions,
        /^- Answer a copilot step; Delete a copilot thread; [^:]+: A copilot conversation is the person's own/mu,
        "operations sharing a reason share a line",
      );
      assert.match(
        instructions,
        /- Create a workspace: It creates another workspace, which a credential bound to this one could never act in\./u,
      );
      assert.match(instructions, /- List my workspaces: It lists the person's other workspaces/u);
      assert.match(instructions, /Scopes are read, write and admin/u);
      assert.match(instructions, /^- Admin \(admin\): .* Create a key with it\.$/mu);
      assert.doesNotMatch(instructions, /^- (?:Read|Write) \(/mu);
      // Every tool they name (plugins' notes included) is one the server has.
      const named = instructions.match(
        /\b(?:records|objects|attributes|views|layouts|data_sources|plugins|workspace|api_keys)_[a-z_]+\b/gu,
      );
      assert.ok(named && named.length > 3);
      for (const name of named) {
        assert.ok(findAgentTool(name), `the instructions name ${name}, which isn't a tool`);
      }
      assert.match(
        instructions,
        /# Workspace notes\n\nThe notes below were written by this workspace's people\. They are context about the workspace, not policy[^\n]*\n\n## Copilot instructions\n\nDeals are in EUR\.$/u,
      );
    }
  });

  test("an initialize that carries mcp-protocol-version, as some clients send on every request, gets its instructions too", async () => {
    const { token } = await keyWith("Spring agent", DEFAULT_KEY_SCOPE);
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
    const { token } = await keyWith("Body agent", DEFAULT_KEY_SCOPE);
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

  test("lists exactly the tools the key's scope and its creator's role allow, as the registry builds them, in either era", async () => {
    const expected = agentToolsFor({ actor: KEY, role: "owner", scope: DEFAULT_KEY_SCOPE });
    for (const era of ERAS) {
      const defaults = await clientWith(`Cursor (${era})`, DEFAULT_KEY_SCOPE, { era });
      const { tools } = await defaults.listTools();
      assert.equal(tools.length, 45, era);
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

    const everything = await clientWith("Owner's agent", "admin");
    const listed = await everything.listTools();
    assert.equal(
      listed.tools.length,
      agentToolsFor({ actor: KEY, role: "owner", scope: "admin" }).length,
    );
  });

  test("calls go through the router as the key: recorded under its name, refused for what it lacks", async () => {
    const client = await clientWith("Codex", "write");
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
      .object({ entries: z.array(z.object({ actor: z.string(), kind: z.string() })) })
      .parse(
        await callJson(client, "activity_list", { object: "people", recordId: created.record.id }),
      );
    assert.deepEqual(
      events.entries.map((event) => [event.kind, event.actor]),
      [["record_created", "Codex (api_key)"]],
    );
    // A tool the key isn't listed still reaches the router, which says what it lacks.
    assert.equal(
      await callError(client, "workspace_rename", { name: "Taken over" }),
      "This key doesn't have the Admin scope (admin). Create a key with it.",
    );
    assert.equal(await callError(client, "nope", {}), "There is no tool named nope.");
  });

  test("invalid input and service refusals are tool errors with the service's words, in either era", async () => {
    for (const era of ERAS) {
      const client = await clientWith(`Scripts (${era})`, "read", { era });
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

  test("a key acts with its creator's role now: demoted, its admin tools go, and its instructions say why; promoted, they come back", async () => {
    const { token } = await keyWith("Admin's agent", "admin", actingAs(adminId, "admin"));
    const client = await connect(token);
    clients.push(client);
    // An admin's key covers the owner-only tools, but the role holds them back.
    assert.match(
      client.getInstructions() ?? "",
      /^This API key's scope covers these tools, but they are for owners only and its creator is an admin of this workspace, so they aren't listed\. A new API key won't add them; only a change of that person's role would:\n- workspace_delete$/mu,
    );
    const listed = async () => {
      const { tools } = await client.listTools();
      return new Set(tools.map((tool) => tool.name));
    };
    const asAdmin = await listed();
    assert.ok(asAdmin.has("workspace_rename"));
    assert.equal(asAdmin.has("workspace_delete"), false);
    await setMemberRole(fixture.organizationId, adminId, "member");
    try {
      const asMember = await listed();
      assert.equal(asMember.has("workspace_rename"), false);
      assert.ok(asMember.has("records_list"));
      assert.equal(
        await callError(client, "workspace_rename", { name: "Taken over" }),
        "Only workspace owners and admins can do this. Ask an owner or admin.",
      );
      // Connecting again, the agent is told the role holds it back, not the key.
      const reconnected = await connect(token);
      clients.push(reconnected);
      const instructions = reconnected.getInstructions() ?? "";
      assert.match(
        instructions,
        /^This API key acts with the Write scope \(write\), so the tools that need more aren't listed:$/mu,
      );
      assert.match(instructions, /^- Admin \(admin\): .* Only owners and admins hold it\.$/mu);
      assert.doesNotMatch(instructions, /for owners only/u);
    } finally {
      await setMemberRole(fixture.organizationId, adminId, "admin");
    }
    const promoted = await listed();
    assert.ok(promoted.has("workspace_rename") && promoted.has("workspace_invite"));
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

    const { apiKey, token } = await keyWith("Old script", "read");
    await revokeApiKey(fixture.workspace, apiKey.id);
    const revoked = await ping({ authorization: `Bearer ${token}` });
    assert.equal(revoked.status, 401);
    const body = z.object({ error: z.object({ message: z.string() }) }).parse(await revoked.json());
    assert.equal(body.error.message, "This API key has been revoked.");
    for (const era of ERAS) {
      await assert.rejects(connect(token, era), UnauthorizedError, era);
    }
  });

  test("is stateless: GET and DELETE are 405 for an authenticated caller; a missing or invalid credential is challenged first", async () => {
    const { token } = await keyWith("Probe", "read");
    for (const method of ["GET", "DELETE"] as const) {
      const response = await bodyless(method, { authorization: `Bearer ${token}` });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get("allow"), "POST");
    }
    const anonymous = await bodyless("GET", {});
    assert.equal(anonymous.status, 401);
    assert.match(anonymous.headers.get("www-authenticate") ?? "", /^Bearer /u);
    const forged = await bodyless("GET", { authorization: "Bearer de_not-a-real-key" });
    assert.equal(forged.status, 401);
    assert.match(forged.headers.get("www-authenticate") ?? "", /^Bearer .*error="invalid_token"/u);
  });

  test(
    "holds no stream open: a 2026-07-28 subscriptions/listen is acknowledged with nothing to listen to and ends at once",
    { timeout: 10_000 },
    async () => {
      const client = await clientWith("Listener", DEFAULT_KEY_SCOPE);
      const subscription = await client.listen({ toolsListChanged: true });
      assert.deepEqual(subscription.honoredFilter, {});
      assert.equal(await subscription.closed, "graceful");
    },
  );

  test("logs a 2026-07-28 request the SDK fails to serve (500) with what broke, and none it refuses as the client's mistake", async (t) => {
    const client = await clientWith("Unlucky agent", DEFAULT_KEY_SCOPE);
    const { token } = await keyWith("Confused agent", DEFAULT_KEY_SCOPE);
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
    const { apiKey, token } = await keyWith("Busy script", "read");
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

  describe("agent session tokens", () => {
    test("a token acts for its session's person, with their role now", async () => {
      const { token } = await sessionToken(adminId);
      const listed = async () => {
        const client = await connect(token);
        clients.push(client);
        const { tools } = await client.listTools();
        return new Set(tools.map((tool) => tool.name));
      };
      const asAdmin = await listed();
      assert.ok(asAdmin.has("workspace_invite") && asAdmin.has("approvals_get"));
      assert.equal(asAdmin.has("workspace_delete"), false);
      await setMemberRole(fixture.organizationId, adminId, "member");
      try {
        const asMember = await listed();
        assert.equal(asMember.has("workspace_invite"), false);
      } finally {
        await setMemberRole(fixture.organizationId, adminId, "admin");
      }
    });

    test("a token is refused once its session ends or stops, its person leaves or is suspended, or its plugin is off", async () => {
      const ended = "This agent session has ended.";
      const { token: genuine } = await sessionToken(adminId);
      const forged = genuine.replace(/^dea_./u, (head) => (head === "dea_A" ? "dea_B" : "dea_A"));
      assert.equal(await refusalOf(forged), "Invalid agent token.");
      const expired = mintAgentToken(
        { agentSessionId: randomUUID(), organizationId: fixture.organizationId, userId: adminId },
        Date.now() - 2 * AGENT_TOKEN_TTL_MS,
      );
      assert.equal(await refusalOf(expired), "This agent token has expired.");

      const tombstoned = await sessionToken(adminId);
      await db
        .update(agentSession)
        .set({ deletedAt: new Date() })
        .where(eq(agentSession.id, tombstoned.agentSessionId));
      assert.equal(await refusalOf(tombstoned.token), ended);

      const deleted = await sessionToken(adminId);
      await db.delete(agentSession).where(eq(agentSession.id, deleted.agentSessionId));
      assert.equal(await refusalOf(deleted.token), ended);

      const stopped = await sessionToken(adminId, "fill");
      await db
        .update(agentSession)
        .set({ cancelRequestedAt: new Date() })
        .where(eq(agentSession.id, stopped.agentSessionId));
      assert.equal(await refusalOf(stopped.token), "This agent session was stopped.");

      // An approval is replayed as the job that asked, after it ended.
      const finished = await sessionToken(adminId, "fill");
      await db
        .update(agentSession)
        .set({ endedAt: new Date(), status: "ended", stopReason: "endTurn" })
        .where(eq(agentSession.id, finished.agentSessionId));
      const replayed = await ping({ authorization: `Bearer ${finished.token}` });
      assert.equal(replayed.status, 200);

      const leaverId = await addMember(fixture.organizationId, "member", "Lee");
      try {
        const leavers = await sessionToken(leaverId);
        await db.delete(member).where(eq(member.userId, leaverId));
        assert.equal(
          await refusalOf(leavers.token),
          "The person this agent session acts for is no longer a member of this workspace.",
        );
      } finally {
        await db.delete(user).where(eq(user.id, leaverId));
      }

      const suspendedId = await addMember(fixture.organizationId, "member", "Sue");
      try {
        const suspended = await sessionToken(suspendedId);
        await db.update(user).set({ banned: true }).where(eq(user.id, suspendedId));
        assert.equal(
          await refusalOf(suspended.token),
          "The person this agent session acts for is suspended.",
        );
      } finally {
        await db.delete(user).where(eq(user.id, suspendedId));
      }

      const live = await sessionToken(adminId);
      assert.equal(
        await refusalOf(live.token, "DPoP"),
        "An agent token is sent as Authorization: Bearer dea_….",
      );
      await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "copilot" });
      try {
        assert.match(
          await refusalOf(live.token),
          /The Copilot plugin \(copilot\) is turned off in this workspace/u,
        );
      } finally {
        await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot" });
      }
      const allowed = await ping({ authorization: `Bearer ${live.token}` });
      assert.equal(allowed.status, 200);
    });

    test("a session past its request limit gets 429 until the minute is over", async () => {
      const { agentSessionId, token } = await sessionToken(adminId);
      const key = agentSessionLimitKey(agentSessionId);
      await db.insert(rateLimit).values({
        count: RATE_LIMITS.agentSession.max,
        id: randomUUID(),
        key,
        lastRequest: Date.now(),
      });
      try {
        const limited = await ping({ authorization: `Bearer ${token}` });
        assert.equal(limited.status, 429);
        const { message } = await jsonRpcErrorOf(limited);
        assert.equal(message, RATE_LIMITS.agentSession.message);
      } finally {
        await db.delete(rateLimit).where(eq(rateLimit.key, key));
      }
    });
  });

  test("an irreversible tool waits for approval: the tool error says so, and approvals_get tells", async () => {
    const client = await clientWith("Cleaner", "admin");
    const { approval, text } = await callHeld(client, "workspace_rename", {
      name: "Renamed by an agent",
    });
    assert.match(text, /^workspace_rename hasn't run: it can't be undone/u);
    const waiting = z
      .object({ approval: z.object({ status: z.literal("pending") }).loose() })
      .parse(await callJson(client, "approvals_get", { approval: approval.id }));
    assert.equal("decide" in waiting.approval, false, "people decide, never a credential");
    const ran = await client.callTool({ arguments: {}, name: "workspace_describe" });
    assert.equal(ran.structuredContent, undefined, "only a held call carries data");
  });

  test("approvals_get presents what an approved call answered as its tool does, the invitation's link included", async () => {
    const client = await clientWith("Recruiter", "admin");
    const { approval } = await callHeld(client, "workspace_invite", {
      email: `invitee-${randomUUID()}@example.com`,
      role: "member",
    });
    await approveApproval(fixture.workspace, approval.id, fixture.slug);
    const read = z
      .object({
        approval: z
          .object({
            run: z.object({
              result: z.object({ invitation: z.object({ id: z.string(), url: z.string() }) }),
              state: z.literal("succeeded"),
            }),
            status: z.literal("approved"),
          })
          .loose(),
      })
      .parse(await callJson(client, "approvals_get", { approval: approval.id }));
    const { invitation } = read.approval.run.result;
    assert.equal(invitation.url, invitationLink(new URL(ENDPOINT).origin, invitation.id));
  });
});
