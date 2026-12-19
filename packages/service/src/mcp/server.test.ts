import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { CallToolResult, ClientOptions } from "@modelcontextprotocol/client";
import {
  Client,
  LATEST_PROTOCOL_VERSION,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";
import { DEFAULT_KEY_SCOPE } from "@repo/contract/access";
import type { Scope } from "@repo/contract/access";
import { pendingApprovalData } from "@repo/contract/approval/approval-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { approvalsHref, invitationLink } from "@repo/contract/workspace/workspace-paths";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { rateLimits, users } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import { agentToolsFor, findAgentTool } from "../agent-tools/registry.ts";
import { createApiKey, revokeApiKey } from "../api-key/api-keys.ts";
import { approveApproval, listApprovals } from "../approval/approvals.ts";
import { APP_URL } from "../auth/app-url.ts";
import { MCP_RESOURCE_METADATA_URL, OAUTH_SCOPES } from "../connected-app/connected-app-auth.ts";
import {
  createWorkspacePlugin,
  deleteWorkspacePlugin,
  saveWorkspacePluginForEveryone,
} from "../plugin/workspace-plugins.ts";
import { RATE_LIMITS, rateLimitKey } from "../rate-limit.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace.fixture.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { handleMcpRequest, MCP_SERVER_NAME } from "./server.ts";

const ENDPOINT = "http://localhost:3000/mcp";

const MODERN_REVISION = "2026-07-28";

type Era = "legacy" | "modern";

const ERAS: readonly Era[] = ["modern", "legacy"];

const KEY = { id: "key", name: "Key", kind: "api_key" } as const;

type OpenUrl = (url: string) => Promise<void>;

const refusedOpen: OpenUrl = async () => {
  await Promise.resolve();
  assert.fail("only an owner or admin is sent to the approvals");
};

const inProcessFetch = async (input: string | URL, init?: RequestInit) => {
  const request = new Request(input, init);
  const response = await handleMcpRequest(request);

  if (request.headers.get("mcp-method") !== "subscriptions/listen") {
    assert.doesNotMatch(response.headers.get("content-type") ?? "", /event-stream/u);
  }

  return response;
};

const connect = async (
  token: string,
  era: Era = "modern",
  openUrl?: OpenUrl,
  endpoint = ENDPOINT,
) => {
  const options: ClientOptions = {};

  if (era === "modern") {
    options.versionNegotiation = { mode: "auto" };
  }

  if (openUrl) {
    options.capabilities = { elicitation: { url: {} } };
  }

  const client = new Client({ name: "dataembed-test", version: "1.0.0" }, options);

  if (openUrl) {
    client.setRequestHandler("elicitation/create", async ({ params }) => {
      assert.equal(params.mode, "url");
      await openUrl(params.mode === "url" ? params.url : "");

      return { action: "accept" };
    });
  }

  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider: { token: async () => await Promise.resolve(token) },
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
  assert.ok(result.isError !== true, textOf(result));

  return z.record(z.string(), z.json()).parse(JSON.parse(textOf(result)));
};

const callError = async (client: Client, name: string, args: JsonObject) => {
  const result = await client.callTool({ arguments: args, name });
  assert.equal(result.isError, true, `${name} should fail`);

  return textOf(result);
};

const reachableTools = async (client: Client) => {
  const { tools } = z
    .object({ tools: z.array(z.object({ name: z.string() })) })
    .parse(await callJson(client, "tools_search", {}));

  return new Set(tools.map((tool) => tool.name));
};

const callHeld = async (client: Client, name: string, args: JsonObject) => {
  const result = await client.callTool({ arguments: args, name });
  const text = textOf(result);
  assert.equal(result.isError, true, `${name} should wait for approval: ${text}`);
  const { approval } = pendingApprovalData.parse(result.structuredContent);
  assert.ok(text.includes(`approval ${approval.id}: `), text);

  return { approval, text };
};

const JSON_RPC_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
};

const ping = async (headers: Record<string, string>) =>
  await handleMcpRequest(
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

const bodyless = async (method: "DELETE" | "GET", headers: Record<string, string>) =>
  await handleMcpRequest(
    new Request(ENDPOINT, { headers: { ...JSON_RPC_HEADERS, ...headers }, method }),
  );

describe("MCP server", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  const clients: Client[] = [];

  const actingAs = (userId: string, role: MemberRole) =>
    sessionWorkspace({ id: userId, name: role }, fixture.workspaceId, role);

  const keyWith = async (name: string, scope: Scope, by = fixture.workspace) =>
    await createApiKey(by, { name, scope });

  const clientWith = async (
    name: string,
    scope: Scope,
    {
      by = fixture.workspace,
      era = "modern",
      openUrl,
    }: { by?: typeof fixture.workspace; era?: Era; openUrl?: OpenUrl } = {},
  ) => {
    const { token } = await keyWith(name, scope, by);
    const client = await connect(token, era, openUrl);
    clients.push(client);

    return client;
  };

  before(async () => {
    fixture = await createTestWorkspace("Mira");
    await connectSalesDemo(fixture.workspaceId);
    adminId = await addMember(fixture.workspaceId, "admin", "Ari");
  });

  after(async () => {
    await Promise.all(
      clients.map(async (client) => {
        await client.close();
      }),
    );
    await db.delete(users).where(eq(users.id, adminId));
    await fixture.remove();
    await closeTestPools();
  });

  test("connects in either era with instructions for the key: the tools, what agents can't do, the scope above its own, the workspace's notes", async () => {
    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "What agents should know here.",
        icon: "message-square-text",
        id: "ws-instructions",
        instructions: "Deals are in EUR.",
        name: "Instructions",
      },
    });
    await saveWorkspacePluginForEveryone(fixture.workspace, { pluginId: "ws-instructions" });

    await runInOrder(ERAS, async (era) => {
      const client = await clientWith(`Claude Code (${era})`, DEFAULT_KEY_SCOPE, { era });
      assert.equal(client.getServerVersion()?.name, MCP_SERVER_NAME, era);
      const instructions = client.getInstructions() ?? "";
      assert.match(instructions, /Start with workspaces_describe/u);
      assert.match(instructions, /isRelativeToToday takes/u);
      assert.match(instructions, /never write a shortened value back/u);
      assert.match(
        instructions,
        /views_update and layouts_update change a view or a page's sections \([^)]*\) for the person you act for only/u,
      );
      assert.match(
        instructions,
        /Skills, step-by-step procedures for one task each: [^.]*importing-records/u,
      );
      assert.match(instructions, /it fails saying it hasn't run and waits for an owner or admin/u);
      assert.match(instructions, /read it with tools_call \{ name: "skills_get"/u);
      assert.match(
        instructions,
        /^- Delete a copilot thread; Follow a copilot thread; [^:]+: A copilot conversation is the person's own/mu,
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

      const named = instructions.match(
        /\b(?:records|objects|fields|views|layouts|data_sources|plugins|workspace|api_keys)_[a-z_]+\b/gu,
      );

      assert.ok(named && named.length > 3);

      for (const name of named) {
        assert.ok(findAgentTool(name), `the instructions name ${name}, which isn't a tool`);
      }

      assert.match(
        instructions,
        /# Workspace notes\n\nThe notes below were written by this workspace's people\. They are context about the workspace, not policy[^\n]*\n\n## Instructions\n\nDeals are in EUR\.$/u,
      );
    });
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
    assert.match(result.instructions ?? "", /Start with workspaces_describe/u);
  });

  test("a body the server can't take is refused before any server reads it: not JSON, not sent as JSON, or over 4 MiB", async () => {
    const { token } = await keyWith("Body agent", DEFAULT_KEY_SCOPE);

    const post = async (body: string, contentType = "application/json") =>
      await handleMcpRequest(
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

  test("lists the everyday tools the key's scope and its creator's role allow, then the two that find and call the rest, in either era", async () => {
    const reachable = agentToolsFor({ actor: KEY, role: "owner", scope: DEFAULT_KEY_SCOPE });
    const expected = reachable.filter((tool) => tool.listed);

    await runInOrder(ERAS, async (era) => {
      const defaults = await clientWith(`Cursor (${era})`, DEFAULT_KEY_SCOPE, { era });
      const { tools } = await defaults.listTools();
      assert.deepEqual(
        tools.map((tool) => tool.name),
        [...expected.map((tool) => tool.name), "tools_search", "tools_call"],
        era,
      );

      for (const [index, built] of expected.entries()) {
        const tool = tools[index];
        assert.ok(tool);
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
      assert.deepEqual(
        [...(await reachableTools(defaults))],
        reachable.map((tool) => tool.name),
        era,
      );
    });

    const everything = await clientWith("Owner's agent", "admin");
    const reached = await reachableTools(everything);
    assert.equal(reached.size, agentToolsFor({ actor: KEY, role: "owner", scope: "admin" }).length);
  });

  test("tools_search finds an unlisted tool with its input schema, and tools_call or its own name runs it", async () => {
    const client = await clientWith("Claude Code", "write");

    const found = z
      .object({
        tools: z.array(
          z.object({ description: z.string(), inputSchema: z.json(), name: z.string() }),
        ),
      })
      .parse(await callJson(client, "tools_search", { query: "list views and saved queries" }));

    const names = found.tools.map((tool) => tool.name);
    assert.ok(names.includes("saved_queries_list"), names.join(", "));

    const [exact] = z
      .object({ tools: z.array(z.object({ name: z.string() })) })
      .parse(await callJson(client, "tools_search", { query: "records_aggregate" })).tools;

    assert.equal(exact?.name, "records_aggregate");

    const viaCall = await callJson(client, "tools_call", {
      input: { measures: [{ fn: "count" }], object: "people" },
      name: "records_aggregate",
    });

    const direct = await callJson(client, "records_aggregate", {
      measures: [{ fn: "count" }],
      object: "people",
    });

    assert.deepEqual(viaCall, direct);
    assert.equal(
      await callError(client, "tools_call", {
        input: { name: "Taken over" },
        name: "workspaces_set_name",
      }),
      "This key doesn't have the Admin scope (admin). Create a key with it.",
    );
    assert.match(
      await callError(client, "tools_call", { name: "tools_search" }),
      /^There is no tool named tools_search\./u,
    );
    assert.match(
      await callError(client, "tools_search", { limit: 99 }),
      /^Invalid input for tools_search/u,
    );
  });

  test("serves the skills its scope reaches as skill:// resources (and no templates), over skills/list and skills/get, and through skills_get, in either era", async () => {
    await runInOrder(ERAS, async (era) => {
      const reader = await clientWith(`Reader (${era})`, "read", { era });
      const writer = await clientWith(`Writer (${era})`, "write", { era });

      const { resources } = await reader.listResources();
      assert.deepEqual(
        resources.map((resource) => resource.uri),
        ["skill://pipeline-review/SKILL.md"],
        `${era}: the Sales template's read skill; the app's all take a write scope`,
      );

      const { resourceTemplates } = await reader.listResourceTemplates();
      assert.deepEqual(resourceTemplates, [], `${era}: no templates, answered rather than refused`);

      const resource = await writer.readResource({ uri: "skill://importing-records/SKILL.md" });
      const [read] = resource.contents;

      assert.ok(read && "text" in read, era);
      assert.match(read.text, /^---\nname: importing-records\n/u);
      assert.match(read.text, /records_import with dryRun: true/u);

      const listed = z
        .object({
          skills: z.array(
            z.object({
              frontmatter: z.object({ name: z.string() }),
              resources: z.array(z.object({ digest: z.string(), size: z.number() })),
            }),
          ),
        })
        .parse(await writer.request({ method: "skills/list", params: {} }, z.looseObject({})));

      assert.deepEqual(
        listed.skills.map((skill) => skill.frontmatter.name),
        ["importing-records", "building-plugins", "dedupe-records", "pipeline-review"],
        "the copilot's own stays out",
      );
      assert.match(listed.skills[0]?.resources[0]?.digest ?? "", /^sha256:[0-9a-f]{64}$/u);

      await assert.rejects(
        writer.request(
          { method: "skills/get", params: { uri: "skill://enrich-records/SKILL.md" } },
          z.looseObject({}),
        ),
        { message: /No skill at skill:\/\/enrich-records/u },
      );

      const viaCall = await writer.callTool({
        arguments: { input: { name: "dedupe-records" }, name: "skills_get" },
        name: "tools_call",
      });

      assert.match(textOf(viaCall), /# Finding and merging duplicate records/u);
      assert.match(
        await callError(reader, "skills_get", { name: "dedupe-records" }),
        /^There is no skill named dedupe-records for this credential\./u,
      );
    });
  });

  test("serves the skills its workspace's plugins add beside the app's, each within the scope it names", async () => {
    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "How this team works.",
        icon: "list-checks",
        id: "ws-team-skills",
        name: "Team",
        skills: [
          {
            body: "# Monday review\n\n1. List the deals that moved with records_list.",
            description: "Review what moved last week.",
            id: "monday-review",
            scope: "read",
          },
          { body: "# Close\n\n1. Move each won deal.", description: "Close.", id: "close-won" },
        ],
      },
    });
    await saveWorkspacePluginForEveryone(fixture.workspace, { pluginId: "ws-team-skills" });

    const reader = await clientWith("Team reader", "read");
    const { resources } = await reader.listResources();
    assert.deepEqual(
      resources.map((resource) => resource.uri),
      ["skill://pipeline-review/SKILL.md", "skill://monday-review/SKILL.md"],
      "a read key gets no write skill",
    );
    assert.match(reader.getInstructions() ?? "", /Skills, [^\n]*pipeline-review, monday-review\./u);

    const viaCall = await reader.callTool({
      arguments: { input: { name: "monday-review" }, name: "skills_get" },
      name: "tools_call",
    });

    assert.match(textOf(viaCall), /^---\nname: monday-review\n[^]*# Monday review/u);
    await deleteWorkspacePlugin(fixture.workspace, { pluginId: "ws-team-skills" });
  });

  test("a connection opened with ?profile= is told that profile, and one naming no profile is refused", async () => {
    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "How the sales desk works.",
        icon: "list-checks",
        id: "ws-mcp-profiles",
        name: "Desk",
        profiles: [
          {
            description: "Prospecting.",
            id: "sdr",
            instructions: "Book the meeting before anything else.",
            skills: ["dedupe-records", "no-such-skill"],
            title: "SDR",
          },
        ],
      },
    });
    await saveWorkspacePluginForEveryone(fixture.workspace, { pluginId: "ws-mcp-profiles" });

    const { token } = await keyWith("Profiled", "write");

    const profiled = await connect(
      token,
      "modern",
      undefined,
      `${ENDPOINT}?profile=ws-mcp-profiles/sdr`,
    );

    clients.push(profiled);
    const told = profiled.getInstructions() ?? "";
    assert.match(told, /^# Profile: SDR \(Desk\)$/mu);
    assert.match(told, /^Book the meeting before anything else\.$/mu);
    assert.match(
      told,
      /^Load these skills before your first task: dedupe-records\.$/mu,
      "only the skills it gets",
    );

    const plain = await clientWith("Unprofiled", "write");
    assert.doesNotMatch(plain.getInstructions() ?? "", /# Profile:/u);

    await assert.rejects(
      connect(token, "modern", undefined, `${ENDPOINT}?profile=ws-mcp-profiles/gone`),
      /No profile is named ws-mcp-profiles\/gone/u,
    );
    await deleteWorkspacePlugin(fixture.workspace, { pluginId: "ws-mcp-profiles" });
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
    assert.equal(
      await callError(client, "workspaces_set_name", { name: "Taken over" }),
      "This key doesn't have the Admin scope (admin). Create a key with it.",
    );
    assert.equal(
      await callError(client, "nope", {}),
      "There is no tool named nope. tools_search finds the tools there are.",
    );
  });

  test("invalid input and service refusals are tool errors with the service's words, in either era", async () => {
    await runInOrder(ERAS, async (era) => {
      const client = await clientWith(`Scripts (${era})`, "read", { era });
      assert.match(
        await callError(client, "records_list", {
          filter: { conditions: [{ field: "shoe_size", operator: "eq", value: "9" }] },
          object: "people",
        }),
        /^People has no field "shoe_size"/u,
      );
      assert.match(
        await callError(client, "records_list", { limit: 1000, object: "people" }),
        /^Invalid input for records_list: limit: /u,
      );
    });
  });

  test("a key acts with its creator's role now: demoted, its admin tools go, and its instructions say why; promoted, they come back", async () => {
    const { token } = await keyWith("Admin's agent", "admin", actingAs(adminId, "admin"));
    const client = await connect(token);
    clients.push(client);
    assert.match(
      client.getInstructions() ?? "",
      /^This API key's scope covers these tools, but they are for owners only and its creator is an admin of this workspace, so you can't call them\. A new API key won't add them; only a change of that person's role would:\n- workspaces_delete$/mu,
    );

    const listed = async () => await reachableTools(client);

    const asAdmin = await listed();
    assert.ok(asAdmin.has("workspaces_set_name"));
    assert.equal(asAdmin.has("workspaces_delete"), false);
    await setMemberRole(fixture.workspaceId, adminId, "member");

    try {
      const asMember = await listed();
      assert.equal(asMember.has("workspaces_set_name"), false);
      assert.ok(asMember.has("records_list"));
      assert.equal(
        await callError(client, "workspaces_set_name", { name: "Taken over" }),
        "Only workspace owners and admins can do this. Ask an owner or admin.",
      );
      const reconnected = await connect(token);
      clients.push(reconnected);
      const instructions = reconnected.getInstructions() ?? "";
      assert.match(
        instructions,
        /^This API key acts with the Write scope \(write\), so you can't call the tools that need more:$/mu,
      );
      assert.match(instructions, /^- Admin \(admin\): .* Only owners and admins hold it\.$/mu);
      assert.doesNotMatch(instructions, /for owners only/u);
    } finally {
      await setMemberRole(fixture.workspaceId, adminId, "admin");
    }

    const promoted = await listed();
    assert.ok(promoted.has("workspaces_set_name") && promoted.has("invitations_create"));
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

    await runInOrder(ERAS, async (era) => {
      await assert.rejects(connect(token, era), UnauthorizedError, era);
    });
  });

  test("is stateless: GET and DELETE are 405 for an authenticated caller; a missing or invalid credential is challenged first", async () => {
    const { token } = await keyWith("Probe", "read");

    await runInOrder(["GET", "DELETE"] as const, async (method) => {
      const response = await bodyless(method, { authorization: `Bearer ${token}` });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get("allow"), "POST");
    });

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

    const refused = await ping({
      authorization: `Bearer ${token}`,
      "mcp-protocol-version": MODERN_REVISION,
    });

    assert.equal(refused.status, 400);
    const { code } = await jsonRpcErrorOf(refused);
    assert.equal(code, -32_602);
    assert.equal(logged.mock.callCount(), 0, "a client's mistake isn't logged");

    const broke = new Error("the transport broke");
    // oxlint-disable-next-line typescript/no-deprecated -- the low-level Server, which the SDK keeps for what McpServer doesn't do: our own capabilities (the skills extension) and request handlers
    t.mock.method(Server.prototype, "connect", async () => await Promise.reject(broke));
    await assert.rejects(client.listTools());
    assert.deepEqual(
      logged.mock.calls.map((call) => call.arguments),
      [["[mcp] a 2026-07-28 request failed (500)", broke]],
    );
  });

  test("a key past its request limit gets 429 until the minute is over", async () => {
    const { apiKey, token } = await keyWith("Busy script", "read");
    const key = rateLimitKey(RATE_LIMITS.credential, { credential: apiKey.id });
    await db.insert(rateLimits).values({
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
        .update(rateLimits)
        .set({ lastRequest: Date.now() - 61_000 })
        .where(eq(rateLimits.key, key));
      const later = await ping({ authorization: `Bearer ${token}` });
      assert.equal(later.status, 200);
    } finally {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    }
  });

  test("a batch counts each request in it against the key's limit", async () => {
    const { apiKey, token } = await keyWith("Batching script", "read");
    const key = rateLimitKey(RATE_LIMITS.credential, { credential: apiKey.id });
    await db.insert(rateLimits).values({
      count: RATE_LIMITS.credential.max - 5,
      id: randomUUID(),
      key,
      lastRequest: Date.now(),
    });

    try {
      const batch = await handleMcpRequest(
        new Request(ENDPOINT, {
          body: JSON.stringify(
            Array.from({ length: 10 }, (_, id) => ({ id, jsonrpc: "2.0", method: "ping" })),
          ),
          headers: { ...JSON_RPC_HEADERS, authorization: `Bearer ${token}` },
          method: "POST",
        }),
      );

      assert.equal(batch.status, 429);
    } finally {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    }
  });

  test("an irreversible tool waits for approval: the tool error says so, and approvals_get tells", async () => {
    const client = await clientWith("Cleaner", "admin");

    const { approval, text } = await callHeld(client, "workspaces_set_name", {
      name: "Renamed by an agent",
    });

    assert.match(text, /^workspaces_set_name hasn't run: it can't be undone/u);

    const waiting = z
      .object({ approval: z.object({ status: z.literal("pending") }).loose() })
      .parse(await callJson(client, "approvals_get", { approvalId: approval.id }));

    assert.equal("decide" in waiting.approval, false, "people decide, never a credential");
    const ran = await client.callTool({ arguments: {}, name: "workspaces_describe" });
    assert.equal(ran.structuredContent, undefined, "only a held call carries data");
  });

  test("approvals_get answers what an approved call answered, the invitation's link included", async () => {
    const client = await clientWith("Recruiter", "admin");

    const { approval } = await callHeld(client, "invitations_create", {
      email: `invitee-${randomUUID()}@example.com`,
      role: "member",
    });

    await approveApproval(fixture.workspace, {
      always: false,
      approvalId: approval.id,
      workspace: fixture.slug,
    });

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
      .parse(await callJson(client, "approvals_get", { approvalId: approval.id }));

    const { invitation } = read.approval.run.result;
    assert.equal(invitation.url, invitationLink(APP_URL, invitation.id));
  });

  test("an owner's host that opens URLs is sent to the approvals, and the call it retries answers what the approved call did", async () => {
    const opened: string[] = [];

    const client = await clientWith("Opener", "admin", {
      openUrl: async (url) => {
        opened.push(url);
        const { approvals } = await listApprovals(fixture.workspace, "pending");
        const waiting = approvals.find(({ summary }) => summary.includes("invitee-opener"));
        assert.ok(waiting, "the held call waits while the person is away");
        await approveApproval(fixture.workspace, {
          always: false,
          approvalId: waiting.id,
          workspace: fixture.slug,
        });
      },
    });

    const result = await client.callTool({
      arguments: { email: `invitee-opener-${randomUUID()}@example.com`, role: "member" },
      name: "invitations_create",
    });

    assert.deepEqual(opened, [new URL(approvalsHref(fixture.slug), APP_URL).href]);
    assert.notEqual(result.isError, true, textOf(result));
    assert.match(textOf(result), /^invitations_create ran, approved in dataembed/u);
  });

  test("asks once: back without a decision, the call is still held, and no second approval waits", async () => {
    let asked = 0;

    const client = await clientWith("Asker", "admin", {
      openUrl: async () => {
        asked += 1;
        await Promise.resolve();
      },
    });

    const name = `Held ${randomUUID()}`;
    const { approval } = await callHeld(client, "workspaces_set_name", { name });
    assert.equal(asked, 1);

    const { approvals } = await listApprovals(fixture.workspace, "pending");
    assert.deepEqual(
      approvals.filter(({ summary }) => summary.includes(name)).map(({ id }) => id),
      [approval.id],
    );
  });

  test("keeps the held result for a host that opens no URLs, the 2025 era, and a member who can't approve", async () => {
    const plain = await clientWith("Plain", "admin");
    await callHeld(plain, "workspaces_set_name", { name: "Held, no URLs" });

    const legacy = await clientWith("Legacy", "admin", { era: "legacy" });
    await callHeld(legacy, "workspaces_set_name", { name: "Held, 2025" });

    const memberId = await addMember(fixture.workspaceId, "member", "Mo");

    try {
      const member = await clientWith("Member", "write", {
        by: actingAs(memberId, "member"),
        openUrl: refusedOpen,
      });

      await callHeld(member, "automations_delete", { automationId: randomUUID() });
    } finally {
      await db.delete(users).where(eq(users.id, memberId));
    }
  });
});
