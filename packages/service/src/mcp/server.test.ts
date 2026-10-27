import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ApiKeyScope } from "@repo/contract/ai/ai-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordWriteIntent } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { createApiKey, revokeApiKey } from "../api-keys/api-keys";
import { ensureWorkspace } from "../crm/bootstrap";
import { REFUSE_FOR_GOOD, withAppTrigger } from "../testing/app-trigger";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { handleMcpRequest, MCP_SERVER_NAME } from "./server";

/**
 * The MCP server through the SDK's own client, over Streamable HTTP served by the route handler
 * in-process (a fetch that calls `handleMcpRequest`): initialize, scope-filtered tools/list,
 * tools/call, and the authentication failures a client sees.
 */
const skip = process.env.TEST_POSTGRES_URL ? false : "TEST_POSTGRES_URL is unset";

const ENDPOINT = "http://localhost:3000/api/mcp";

const inProcessFetch = (input: string | URL | Request, init?: RequestInit) =>
  handleMcpRequest(new Request(input, init));

const connect = async (token: string) => {
  const client = new Client({ name: "dataembed-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(ENDPOINT), {
    fetch: inProcessFetch,
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
};

const textOf = (result: CallToolResult) => {
  const [first] = result.content;
  assert.equal(first?.type, "text");
  return first.type === "text" ? first.text : "";
};

const callJson = async (client: Client, name: string, args: JsonObject) => {
  const result = CallToolResultSchema.parse(await client.callTool({ arguments: args, name }));
  assert.ok(!result.isError, textOf(result));
  return z.record(z.string(), z.json()).parse(JSON.parse(textOf(result)));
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

/** A bodyless request with another method. */
const bodyless = (method: "DELETE" | "GET", headers: Record<string, string>) =>
  handleMcpRequest(new Request(ENDPOINT, { headers: { ...JSON_RPC_HEADERS, ...headers }, method }));

describe("MCP server", { skip }, () => {
  let fixture: TestWorkspace;
  const clients: Client[] = [];

  const keyWith = (name: string, scopes: ApiKeyScope[]) =>
    createApiKey(fixture.workspace, { name, scopes });

  const clientWith = async (name: string, scopes: ApiKeyScope[]) => {
    const { token } = await keyWith(name, scopes);
    const client = await connect(token);
    clients.push(client);
    return client;
  };

  before(async () => {
    fixture = await createTestWorkspace("Mira");
    await ensureWorkspace(fixture.organizationId);
  });

  after(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await fixture.remove();
    await closeTestPools();
  });

  test("initializes as dataembed with instructions for agents", async () => {
    const client = await clientWith("Claude Code", ["records:read"]);
    assert.equal(client.getServerVersion()?.name, MCP_SERVER_NAME);
    assert.match(client.getInstructions() ?? "", /describe_workspace/u);
  });

  test("lists exactly the tools the key's scopes allow, with annotations", async () => {
    const everything = await clientWith("Cursor", [
      "records:read",
      "records:write",
      "schema:read",
      "plugins:run",
    ]);
    const { tools } = await everything.listTools();
    assert.deepEqual(
      tools.map((tool) => tool.name),
      [
        "describe_workspace",
        "query_records",
        "get_record",
        "create_record",
        "update_record",
        "delete_records",
        "list_actions",
        "run_action",
        "get_run",
      ],
    );
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    assert.deepEqual(byName.get("query_records")?.annotations, {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
      title: "Query records",
    });
    assert.equal(byName.get("delete_records")?.annotations?.destructiveHint, true);
    assert.equal(byName.get("create_record")?.annotations?.readOnlyHint, false);
    assert.equal(byName.get("run_action")?.annotations?.openWorldHint, true);
    const input = byName.get("query_records")?.inputSchema;
    assert.deepEqual(input?.required, ["object"]);
    assert.ok(input?.properties && "filter" in input.properties);

    const reader = await clientWith("Report bot", ["records:read"]);
    const readable = await reader.listTools();
    assert.deepEqual(
      readable.tools.map((tool) => tool.name),
      ["query_records", "get_record"],
    );
    // A tool outside the key's scopes doesn't exist for it.
    const refused = CallToolResultSchema.parse(
      await reader.callTool({
        arguments: { object: "people", values: { name: "X" } },
        name: "create_record",
      }),
    );
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), /create_record not found/u);
  });

  test("queries and creates records, recording the key as the actor", async () => {
    const client = await clientWith("Codex", ["records:read", "records:write"]);
    const people = await callJson(client, "query_records", { object: "people" });
    assert.equal(z.array(z.json()).parse(people.records).length, 4);

    const created = z.object({ created: z.object({ id: z.string(), label: z.string() }) }).parse(
      await callJson(client, "create_record", {
        object: "people",
        values: { email: "kai@example.com", name: "Kai Moreno" },
      }),
    );
    assert.equal(created.created.label, "Kai Moreno");

    const read = z
      .object({ activity: z.array(z.object({ actor: z.string(), kind: z.string() })) })
      .parse(
        await callJson(client, "get_record", {
          include: ["activity"],
          object: "people",
          recordId: created.created.id,
        }),
      );
    assert.deepEqual(
      read.activity.map((event) => [event.kind, event.actor]),
      [["created", "Codex (api_key)"]],
    );
  });

  test("a write whose recording is delayed is a result with a warning, not a tool error", async () => {
    const client = await clientWith("Loader", ["records:read", "records:write"]);
    try {
      const result = await withAppTrigger(
        "record_event",
        fixture.organizationId,
        REFUSE_FOR_GOOD,
        async () =>
          CallToolResultSchema.parse(
            await client.callTool({
              arguments: { object: "people", values: { name: "Lou Delayed" } },
              name: "create_record",
            }),
          ),
      );
      assert.notEqual(result.isError, true);
      const output = z
        .object({
          created: z.object({ id: z.string() }),
          warning: z.object({
            attributeIds: z.array(z.string()),
            code: z.literal("RECORDING_DELAYED"),
            message: z.string(),
          }),
        })
        .parse(JSON.parse(textOf(result)));
      assert.equal(
        output.warning.message,
        "Saved to Workspace database. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest.",
      );
    } finally {
      await db
        .delete(recordWriteIntent)
        .where(eq(recordWriteIntent.organizationId, fixture.organizationId));
    }
  });

  test("reports invalid input and service refusals as tool errors", async () => {
    const client = await clientWith("Scripts", ["records:read"]);
    const unknown = CallToolResultSchema.parse(
      await client.callTool({
        arguments: {
          filter: { conditions: [{ attribute: "shoe_size", operator: "eq", value: "9" }] },
          object: "people",
        },
        name: "query_records",
      }),
    );
    assert.equal(unknown.isError, true);
    assert.match(textOf(unknown), /^People has no attribute "shoe_size"/u);

    const invalid = CallToolResultSchema.parse(
      await client.callTool({
        arguments: { limit: 1000, object: "people" },
        name: "query_records",
      }),
    );
    assert.equal(invalid.isError, true);
    assert.match(textOf(invalid), /limit/u);
  });

  test("refuses missing, unknown and revoked keys with a Bearer challenge", async () => {
    const missing = await ping({});
    assert.equal(missing.status, 401);
    assert.equal(missing.headers.get("www-authenticate"), 'Bearer realm="dataembed"');

    const unknown = await ping({ authorization: "Bearer de_not-a-real-key" });
    assert.equal(unknown.status, 401);
    assert.match(unknown.headers.get("www-authenticate") ?? "", /error="invalid_token"/u);

    const { apiKey, token } = await keyWith("Old script", ["records:read"]);
    await revokeApiKey(fixture.workspace, apiKey.id);
    const revoked = await ping({ authorization: `Bearer ${token}` });
    assert.equal(revoked.status, 401);
    const body = z.object({ error: z.object({ message: z.string() }) }).parse(await revoked.json());
    assert.equal(body.error.message, "This API key has been revoked.");
    await assert.rejects(connect(token));
  });

  test("is stateless: GET and DELETE are 405 for an authenticated caller", async () => {
    const { token } = await keyWith("Probe", ["records:read"]);
    for (const method of ["GET", "DELETE"] as const) {
      const response = await bodyless(method, { authorization: `Bearer ${token}` });
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.get("allow"), "POST");
    }
  });
});
