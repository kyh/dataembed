/**
 * The platform over a real SDK client whose fetch answers from here: what each call sends the
 * Managed Agents API, and how what it answers maps into our types.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import Anthropic from "@anthropic-ai/sdk";

import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { AgentPlatformError, createAgentPlatform } from "./platform";
import type { AgentEvent, AgentPlatformFailure, AgentWebhookEvent } from "./platform";

interface SentRequest {
  method: string;
  url: URL;
  beta: string | null;
  body: JsonObject | null;
}

type Answer = (request: SentRequest) => Response;

const sse = (events: readonly JsonObject[]) =>
  new Response(
    [
      "event: ping\ndata: {}\n\n",
      ...events.map(
        (event) => `event: ${String(event.type ?? "message")}\ndata: ${JSON.stringify(event)}\n\n`,
      ),
    ].join(""),
    { headers: { "content-type": "text/event-stream" } },
  );

const apiError = (status: number, type: string) =>
  Response.json({ error: { message: `${type} here`, type }, type: "error" }, { status });

/** A platform whose every request is kept and answered by `answer`; the SDK retries none by default. */
const stubbed = (answer: Answer, { maxRetries = 0 } = {}) => {
  const requests: SentRequest[] = [];
  const client = new Anthropic({
    apiKey: "sk-ant-test",
    baseURL: "https://api.test",
    fetch: async (input, init) => {
      const sent = new Request(input, init);
      const raw = await sent.text();
      const request: SentRequest = {
        beta: sent.headers.get("anthropic-beta"),
        body: raw === "" ? null : jsonObjectSchema.parse(JSON.parse(raw)),
        method: sent.method,
        url: new URL(sent.url),
      };
      requests.push(request);
      return answer(request);
    },
    maxRetries,
  });
  return {
    platform: createAgentPlatform({ agentId: "agent_1", client, environmentId: "env_1" }),
    requests,
  };
};

const SESSION = {
  agent: { id: "agent_1", type: "agent", version: 3 },
  archived_at: null,
  budget: { max_list_cost: { amount: "500", currency: "USD" }, type: "limit" },
  created_at: "2026-11-08T10:00:00Z",
  environment_id: "env_1",
  id: "sesn_1",
  metadata: { workspace: "acme" },
  status: "idle",
  title: "Ask",
  type: "session",
  usage: { list_cost: { amount: "12", currency: "USD" } },
  vault_ids: ["vlt_1"],
};

const VAULT = {
  archived_at: null,
  created_at: "2026-11-08T10:00:00Z",
  display_name: "Thread sesn_1",
  id: "vlt_1",
  metadata: { agent_session_id: "as_1" },
  type: "vault",
  updated_at: "2026-11-08T10:00:00Z",
};

const CREDENTIAL = {
  archived_at: null,
  auth: { mcp_server_url: "https://www.dataembed.test/api/mcp", type: "static_bearer" },
  created_at: "2026-11-08T10:00:00Z",
  id: "vcrd_1",
  metadata: {},
  type: "vault_credential",
  updated_at: "2026-11-08T10:00:00Z",
  vault_id: "vlt_1",
};

/** A webhook signing key, and a delivery signed with it as the platform signs one. */
const SIGNING_KEY = `whsec_${Buffer.from("a signing key of thirty-two bytes").toString("base64")}`;

const signed = (payload: JsonObject, key = SIGNING_KEY) => {
  const body = JSON.stringify(payload);
  const id = String(payload.id);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const mac = createHmac("sha256", Buffer.from(key.slice("whsec_".length), "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return {
    body,
    headers: new Headers({
      "webhook-id": id,
      "webhook-signature": `v1,${mac}`,
      "webhook-timestamp": timestamp,
    }),
  };
};

const webhook = (id: string, type: string) => ({
  created_at: "2026-11-08T10:00:02Z",
  data: { id: "sesn_1", organization_id: "org_1", type, workspace_id: "wrkspc_1" },
  id,
  type: "event",
});

const failureOf = async (work: Promise<unknown>): Promise<AgentPlatformFailure | "other"> => {
  try {
    await work;
  } catch (error) {
    return error instanceof AgentPlatformError ? error.failure : "other";
  }
  return "other";
};

/** How unwrapping a webhook delivery fails, or "verified". */
const unwrapFailure = (
  unwrap: () => AgentWebhookEvent,
): AgentPlatformFailure | "other" | "verified" => {
  try {
    unwrap();
  } catch (error) {
    return error instanceof AgentPlatformError ? error.failure : "other";
  }
  return "verified";
};

const collect = async (events: AsyncIterable<AgentEvent>) => {
  const all: AgentEvent[] = [];
  for await (const event of events) {
    all.push(event);
  }
  return all;
};

const at = "2026-11-08T10:00:01Z";
const text = (value: string) => [{ text: value, type: "text" }];

/** Each event the API sends, and what it is to us. */
const MAPPED: readonly [JsonObject, AgentEvent][] = [
  [
    { content: text("Hi"), id: "sevt_1", processed_at: null, type: "user.message" },
    { id: "sevt_1", kind: "userMessage", processedAt: null, text: "Hi" },
  ],
  [
    { content: text("Notes"), id: "sevt_2", processed_at: at, type: "system.message" },
    { id: "sevt_2", kind: "systemMessage", processedAt: at, text: "Notes" },
  ],
  [
    {
      content: [...text("Two "), ...text("blocks")],
      id: "sevt_3",
      processed_at: at,
      type: "agent.message",
    },
    { id: "sevt_3", kind: "agentMessage", processedAt: at, text: "Two blocks" },
  ],
  [
    {
      evaluated_permission: "allow",
      id: "sevt_4",
      input: { query: "acme" },
      mcp_server_name: "dataembed",
      name: "records_search",
      processed_at: at,
      type: "agent.mcp_tool_use",
    },
    {
      id: "sevt_4",
      input: { query: "acme" },
      kind: "toolUse",
      name: "records_search",
      permission: "allow",
      processedAt: at,
      runner: { kind: "mcp", server: "dataembed" },
      threadId: null,
    },
  ],
  [
    {
      evaluated_permission: "ask",
      id: "sevt_5",
      input: { url: "https://acme.test" },
      name: "web_fetch",
      processed_at: at,
      session_thread_id: "sthr_1",
      type: "agent.tool_use",
    },
    {
      id: "sevt_5",
      input: { url: "https://acme.test" },
      kind: "toolUse",
      name: "web_fetch",
      permission: "ask",
      processedAt: at,
      runner: { kind: "sandbox" },
      threadId: "sthr_1",
    },
  ],
  [
    { id: "sevt_6", input: {}, name: "lookup", processed_at: at, type: "agent.custom_tool_use" },
    {
      id: "sevt_6",
      input: {},
      kind: "toolUse",
      name: "lookup",
      permission: null,
      processedAt: at,
      runner: { kind: "custom" },
      threadId: null,
    },
  ],
  [
    {
      content: text("Refused"),
      id: "sevt_7",
      is_error: true,
      mcp_tool_use_id: "sevt_4",
      processed_at: at,
      type: "agent.mcp_tool_result",
    },
    {
      id: "sevt_7",
      isError: true,
      kind: "toolResult",
      processedAt: at,
      text: "Refused",
      toolUseId: "sevt_4",
    },
  ],
  [
    {
      content: text("<html>"),
      id: "sevt_8",
      processed_at: at,
      tool_use_id: "sevt_5",
      type: "agent.tool_result",
    },
    {
      id: "sevt_8",
      isError: false,
      kind: "toolResult",
      processedAt: at,
      text: "<html>",
      toolUseId: "sevt_5",
    },
  ],
  [
    {
      content: text("42"),
      custom_tool_use_id: "sevt_6",
      id: "sevt_9",
      processed_at: at,
      type: "user.custom_tool_result",
    },
    {
      id: "sevt_9",
      isError: false,
      kind: "toolResult",
      processedAt: at,
      text: "42",
      toolUseId: "sevt_6",
    },
  ],
  [
    {
      id: "sevt_10",
      processed_at: at,
      result: "deny",
      tool_use_id: "sevt_5",
      type: "user.tool_confirmation",
    },
    {
      id: "sevt_10",
      kind: "toolConfirmation",
      processedAt: at,
      result: "deny",
      toolUseId: "sevt_5",
    },
  ],
  [
    { id: "sevt_11", processed_at: at, type: "session.status_rescheduled" },
    { id: "sevt_11", kind: "status", processedAt: at, status: "rescheduled" },
  ],
  [
    {
      id: "sevt_12",
      processed_at: at,
      stop_reason: { event_ids: ["sevt_5"], type: "requires_action" },
      type: "session.status_idle",
    },
    {
      id: "sevt_12",
      kind: "idle",
      processedAt: at,
      stopReason: { eventIds: ["sevt_5"], kind: "requiresAction" },
    },
  ],
  [
    {
      id: "sevt_13",
      processed_at: at,
      stop_reason: { type: "budget_reached" },
      type: "session.status_idle",
    },
    { id: "sevt_13", kind: "idle", processedAt: at, stopReason: { kind: "budgetReached" } },
  ],
  [
    {
      id: "sevt_14",
      processed_at: at,
      stop_reason: { type: "a_reason_from_later" },
      type: "session.status_idle",
    },
    {
      id: "sevt_14",
      kind: "idle",
      processedAt: at,
      stopReason: { kind: "other", type: "a_reason_from_later" },
    },
  ],
  [
    {
      id: "sevt_15",
      processed_at: at,
      type: "session.usage",
      usage: { list_cost: { amount: "37", currency: "USD" } },
    },
    { costCents: 37, id: "sevt_15", kind: "usage", processedAt: at },
  ],
  [
    {
      error: {
        mcp_server_name: "dataembed",
        message: "Couldn't reach it",
        retry_status: { type: "retrying" },
        type: "mcp_connection_failed_error",
      },
      id: "sevt_16",
      processed_at: at,
      type: "session.error",
    },
    {
      error: "mcp_connection_failed_error",
      id: "sevt_16",
      kind: "error",
      message: "Couldn't reach it",
      processedAt: at,
      retrying: true,
    },
  ],
  [
    {
      description: null,
      id: "sevt_17",
      name: "Enrich accounts",
      phases: [],
      processed_at: at,
      type: "workflow_run.created",
      workflow_run_id: "wfrn_1",
    },
    {
      id: "sevt_17",
      kind: "workflowRunCreated",
      name: "Enrich accounts",
      processedAt: at,
      runId: "wfrn_1",
    },
  ],
  [
    {
      id: "sevt_18",
      processed_at: at,
      result: { type: "stopped" },
      type: "workflow_run.status_ended",
      workflow_run_id: "wfrn_1",
    },
    {
      id: "sevt_18",
      kind: "workflowRunEnded",
      outcome: "stopped",
      processedAt: at,
      runId: "wfrn_1",
    },
  ],
  [
    { id: "sevt_19", processed_at: at, type: "agent.thinking" },
    { id: "sevt_19", kind: "other", processedAt: at, type: "agent.thinking" },
  ],
];

describe("the agent platform", () => {
  test("creates a session of the agent, in the environment, with its vaults and budget", async () => {
    const { platform, requests } = stubbed(() => Response.json(SESSION));
    const session = await platform.createSession({
      budgetCents: 500,
      metadata: { workspace: "acme" },
      title: "Ask",
      vaultIds: ["vlt_1"],
    });
    assert.deepEqual(session, {
      agentVersion: 3,
      archivedAt: null,
      budgetCents: 500,
      costCents: 12,
      createdAt: "2026-11-08T10:00:00Z",
      id: "sesn_1",
      metadata: { workspace: "acme" },
      status: "idle",
      title: "Ask",
      vaultIds: ["vlt_1"],
    });
    const [request] = requests;
    assert.equal(request?.method, "POST");
    assert.equal(request?.url.pathname, "/v1/sessions");
    assert.match(request?.beta ?? "", /managed-agents-/u);
    assert.deepEqual(request?.body, {
      agent: { id: "agent_1", type: "agent" },
      budget: { max_list_cost: { amount: "500", currency: "USD" }, type: "limit" },
      environment_id: "env_1",
      metadata: { workspace: "acme" },
      title: "Ask",
      vault_ids: ["vlt_1"],
    });
  });

  test("a pinned version, or our MCP endpoint of this deployment, goes with the agent", async () => {
    const { platform, requests } = stubbed(() => Response.json(SESSION));
    await platform.createSession({
      agentVersion: 3,
      budgetCents: 100,
      mcpServerUrl: "https://preview.dataembed.test/api/mcp",
      title: "Ask",
      vaultIds: [],
    });
    assert.deepEqual(requests[0]?.body?.agent, {
      id: "agent_1",
      mcp_servers: [
        { name: "dataembed", type: "url", url: "https://preview.dataembed.test/api/mcp" },
      ],
      type: "agent_with_overrides",
      version: 3,
    });
  });

  test("a budget that isn't a positive whole number of cents is refused before any request", async () => {
    const { platform, requests } = stubbed(() => Response.json(SESSION));
    for (const budgetCents of [0, -5, 1.5, Number.NaN]) {
      await assert.rejects(
        platform.createSession({ budgetCents, title: "Ask", vaultIds: [] }),
        RangeError,
      );
    }
    assert.equal(requests.length, 0);
  });

  test("updates a session's title, metadata and budget, and leaves out what isn't changing", async () => {
    const { platform, requests } = stubbed(() =>
      Response.json({
        ...SESSION,
        budget: { max_list_cost: { amount: "900", currency: "USD" }, type: "limit" },
      }),
    );
    const session = await platform.updateSession("sesn_1", {
      budgetCents: 900,
      metadata: { stale: null, workspace: "acme" },
      title: "Renamed",
    });
    assert.equal(session.budgetCents, 900);
    await platform.updateSession("sesn_1", { title: "Again" });
    assert.deepEqual(
      requests.map(({ body, method, url }) => [method, url.pathname, body]),
      [
        [
          "POST",
          "/v1/sessions/sesn_1",
          {
            budget: { max_list_cost: { amount: "900", currency: "USD" }, type: "limit" },
            metadata: { stale: null, workspace: "acme" },
            title: "Renamed",
          },
        ],
        ["POST", "/v1/sessions/sesn_1", { title: "Again" }],
      ],
    );
    await assert.rejects(platform.updateSession("sesn_1", { budgetCents: 0 }), RangeError);
    assert.equal(requests.length, 2);
  });

  test("keeps a session's bearer in a vault: create, store, rotate, delete", async () => {
    const { platform, requests } = stubbed(({ method, url }) => {
      if (url.pathname.endsWith("/credentials") || url.pathname.endsWith("/vcrd_1")) {
        return Response.json(CREDENTIAL);
      }
      return Response.json(method === "DELETE" ? { id: "vlt_1", type: "vault_deleted" } : VAULT);
    });
    assert.deepEqual(
      await platform.createVault({
        displayName: "Thread sesn_1",
        metadata: { agent_session_id: "as_1" },
      }),
      {
        createdAt: "2026-11-08T10:00:00Z",
        displayName: "Thread sesn_1",
        id: "vlt_1",
        metadata: { agent_session_id: "as_1" },
      },
    );
    assert.equal(
      await platform.putCredential("vlt_1", {
        mcpServerUrl: "https://www.dataembed.test/api/mcp",
        token: "dea_one",
      }),
      "vcrd_1",
    );
    await platform.updateCredential("vlt_1", "vcrd_1", "dea_two");
    assert.equal(await platform.deleteVault("vlt_1"), "deleted");
    assert.deepEqual(
      requests.map(({ body, method, url }) => [method, url.pathname, body]),
      [
        [
          "POST",
          "/v1/vaults",
          { display_name: "Thread sesn_1", metadata: { agent_session_id: "as_1" } },
        ],
        [
          "POST",
          "/v1/vaults/vlt_1/credentials",
          {
            auth: {
              mcp_server_url: "https://www.dataembed.test/api/mcp",
              token: "dea_one",
              type: "static_bearer",
            },
          },
        ],
        [
          "POST",
          "/v1/vaults/vlt_1/credentials/vcrd_1",
          { auth: { token: "dea_two", type: "static_bearer" } },
        ],
        ["DELETE", "/v1/vaults/vlt_1", null],
      ],
    );
  });

  test("a session or vault that doesn't exist is null, and deleting it again is gone", async () => {
    const { platform } = stubbed(() => apiError(404, "not_found_error"));
    assert.equal(await platform.getSession("sesn_missing"), null);
    assert.equal(await platform.deleteSession("sesn_missing"), "gone");
    assert.equal(await platform.deleteVault("vlt_missing"), "gone");
    assert.equal(
      await failureOf(platform.updateCredential("vlt_missing", "vcrd_1", "dea_two")),
      "notFound",
    );
  });

  test("a refusal is a failure of ours, by its status", async () => {
    const cases: [number, string, AgentPlatformFailure][] = [
      [400, "invalid_request_error", "rejected"],
      [401, "authentication_error", "unauthorized"],
      [403, "permission_error", "unauthorized"],
      [404, "not_found_error", "notFound"],
      [409, "conflict_error", "conflict"],
      [429, "rate_limit_error", "unavailable"],
      [500, "api_error", "unavailable"],
    ];
    for (const [status, type, failure] of cases) {
      const { platform } = stubbed(() => apiError(status, type));
      assert.equal(await failureOf(platform.archiveSession("sesn_1")), failure, `${status}`);
    }
    const { platform } = stubbed(() => apiError(409, "conflict_error"));
    assert.equal(await failureOf(platform.deleteSession("sesn_1")), "conflict");
  });

  test("sends each kind of event as the API takes it, and answers their ids", async () => {
    const { platform, requests } = stubbed(() =>
      Response.json({ data: [{ id: "sevt_a" }, { id: "sevt_b" }] }),
    );
    const ids = await platform.sendEvents("sesn_1", [
      { kind: "system", text: "Workspace notes" },
      { kind: "message", text: "Find Acme" },
      { kind: "interrupt" },
      { kind: "toolConfirmation", result: "allow", toolUseId: "sevt_5" },
      {
        denyMessage: "Not that one",
        kind: "toolConfirmation",
        result: "deny",
        toolUseId: "sevt_6",
      },
      { isError: true, kind: "customToolResult", text: "Failed", toolUseId: "sevt_7" },
    ]);
    assert.deepEqual(ids, ["sevt_a", "sevt_b"]);
    assert.equal(requests[0]?.url.pathname, "/v1/sessions/sesn_1/events");
    assert.deepEqual(requests[0]?.body, {
      events: [
        { content: text("Workspace notes"), type: "system.message" },
        { content: text("Find Acme"), type: "user.message" },
        { type: "user.interrupt" },
        { result: "allow", tool_use_id: "sevt_5", type: "user.tool_confirmation" },
        {
          deny_message: "Not that one",
          result: "deny",
          tool_use_id: "sevt_6",
          type: "user.tool_confirmation",
        },
        {
          content: text("Failed"),
          custom_tool_use_id: "sevt_7",
          is_error: true,
          type: "user.custom_tool_result",
        },
      ],
    });
  });

  test("a send that fails isn't resent: it could post the same message twice", async () => {
    const { platform, requests } = stubbed(() => apiError(500, "api_error"), { maxRetries: 2 });
    assert.equal(
      await failureOf(platform.sendEvents("sesn_1", [{ kind: "message", text: "Once" }])),
      "unavailable",
    );
    assert.equal(requests.length, 1);
  });

  test("maps every event of the history, page after page, in the order asked", async () => {
    const half = Math.ceil(MAPPED.length / 2);
    const { platform, requests } = stubbed(({ url }) =>
      url.searchParams.get("page") === "next"
        ? Response.json({ data: MAPPED.slice(half).map(([sent]) => sent), next_page: null })
        : Response.json({ data: MAPPED.slice(0, half).map(([sent]) => sent), next_page: "next" }),
    );
    assert.deepEqual(
      await collect(platform.listEvents("sesn_1", { order: "desc" })),
      MAPPED.map(([, mapped]) => mapped),
    );
    assert.deepEqual(
      requests.map(({ url }) => [url.pathname, url.searchParams.get("order")]),
      [
        ["/v1/sessions/sesn_1/events", "desc"],
        ["/v1/sessions/sesn_1/events", "desc"],
      ],
    );
  });

  test("streams what happens next, with the agent's text as it is written when asked", async () => {
    const { platform, requests } = stubbed(() =>
      sse([
        { event: { id: "sevt_3", type: "agent.message" }, type: "event_start" },
        {
          delta: { content: { text: "Two ", type: "text" }, index: 0, type: "content_delta" },
          event_id: "sevt_3",
          type: "event_delta",
        },
        MAPPED[2]?.[0] ?? {},
        { id: "sevt_20", processed_at: at, type: "session.status_running" },
      ]),
    );
    const events = await collect(await platform.streamEvents("sesn_1", { previews: true }));
    assert.deepEqual(events, [
      { eventId: "sevt_3", kind: "previewStart" },
      { eventId: "sevt_3", index: 0, kind: "previewDelta", text: "Two " },
      MAPPED[2]?.[1],
      { id: "sevt_20", kind: "status", processedAt: at, status: "running" },
    ]);
    assert.equal(requests[0]?.url.pathname, "/v1/sessions/sesn_1/events/stream");
    assert.deepEqual(requests[0]?.url.searchParams.getAll("event_deltas[]"), ["agent.message"]);
  });

  test("an error on the stream is a failure of ours, and an abort ends it quietly", async () => {
    const failing = stubbed(
      () =>
        new Response(
          `event: error\ndata: ${JSON.stringify({ error: { type: "api_error" } })}\n\n`,
          {
            headers: { "content-type": "text/event-stream" },
          },
        ),
    );
    assert.equal(
      await failureOf(collect(await failing.platform.streamEvents("sesn_1"))),
      "unavailable",
    );

    const { platform } = stubbed(() => sse([]));
    const aborted = new AbortController();
    aborted.abort();
    assert.deepEqual(
      await collect(await platform.streamEvents("sesn_1", { signal: aborted.signal })),
      [],
    );
  });

  test("reads a webhook delivery it can verify, by the session it is about", () => {
    const { platform, requests } = stubbed(() => Response.json({}));
    const cases: [string, AgentWebhookEvent][] = [
      [
        "session.status_run_started",
        {
          change: "runStarted",
          createdAt: "2026-11-08T10:00:02Z",
          id: "whe_1",
          kind: "session",
          sessionId: "sesn_1",
        },
      ],
      [
        "session.status_idled",
        {
          change: "idled",
          createdAt: "2026-11-08T10:00:02Z",
          id: "whe_1",
          kind: "session",
          sessionId: "sesn_1",
        },
      ],
      [
        "session.deleted",
        {
          change: "deleted",
          createdAt: "2026-11-08T10:00:02Z",
          id: "whe_1",
          kind: "session",
          sessionId: "sesn_1",
        },
      ],
      [
        "session.thread_idled",
        {
          createdAt: "2026-11-08T10:00:02Z",
          id: "whe_1",
          kind: "other",
          type: "session.thread_idled",
        },
      ],
    ];
    for (const [type, expected] of cases) {
      const { body, headers } = signed(webhook("whe_1", type));
      assert.deepEqual(platform.unwrapWebhook(body, headers, SIGNING_KEY), expected, type);
    }
    assert.equal(requests.length, 0);
  });

  test("a webhook delivery that doesn't verify is unauthorized", () => {
    const { platform } = stubbed(() => Response.json({}));
    const { body, headers } = signed(webhook("whe_2", "session.status_idled"));
    const otherKey = `whsec_${Buffer.from("another key, also of 32 bytes!!!").toString("base64")}`;
    assert.equal(
      unwrapFailure(() => platform.unwrapWebhook(body, headers, SIGNING_KEY)),
      "verified",
    );
    assert.equal(
      unwrapFailure(() => platform.unwrapWebhook(`${body} `, headers, SIGNING_KEY)),
      "unauthorized",
    );
    assert.equal(
      unwrapFailure(() => platform.unwrapWebhook(body, headers, otherKey)),
      "unauthorized",
    );
    assert.equal(
      unwrapFailure(() => platform.unwrapWebhook(body, new Headers(), SIGNING_KEY)),
      "unauthorized",
    );
  });
});

const REPO = new URL("../../../../", import.meta.url);

/** Every source file under each workspace package's `src/`. */
const workspaceSources = () =>
  ["apps", "packages", "plugins"].flatMap((group) =>
    readdirSync(new URL(`${group}/`, REPO), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => new URL(`${group}/${entry.name}/src/`, REPO))
      .filter((src) => existsSync(src))
      .flatMap((src) =>
        readdirSync(src, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
          .map((entry) => `${entry.parentPath}/${entry.name}`),
      ),
  );

test("the platform is the only module that imports the Anthropic SDK", () => {
  const importers = workspaceSources()
    .filter((path) => !path.endsWith(".test.ts"))
    .filter((path) => /["']@anthropic-ai\/sdk(?:\/[^"']*)?["']/u.test(readFileSync(path, "utf-8")))
    .map((path) => path.slice(new URL(REPO).pathname.length));
  assert.deepEqual(importers, ["packages/service/src/agent/platform.ts"]);
});
