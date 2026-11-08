/** The fake holds to the platform's contract, so a test written against it holds for the real one. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { AgentPlatformError } from "../agent/platform";
import type {
  AgentEvent,
  AgentPlatformFailure,
  AgentUserEvent,
  AgentWebhookEvent,
} from "../agent/platform";
import { createFakeAgentPlatform } from "./fake-agent-platform";

const NEW_SESSION = { budgetCents: 500, title: "Ask", vaultIds: ["vlt_1"] };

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

/** The kinds of the first `count` events of a stream. */
const take = async (events: AsyncIterable<AgentEvent>, count: number) => {
  const kinds: string[] = [];
  for await (const event of events) {
    kinds.push(event.kind);
    if (kinds.length === count) {
      break;
    }
  }
  return kinds;
};

const collect = async (events: AsyncIterable<AgentEvent>) => {
  const all: AgentEvent[] = [];
  for await (const event of events) {
    all.push(event);
  }
  return all;
};

const kindsOf = async (events: AsyncIterable<AgentEvent>) => {
  const all = await collect(events);
  return all.map((event) => event.kind);
};

describe("the fake agent platform", () => {
  test("a session starts idle, with what it was made with", async () => {
    const platform = createFakeAgentPlatform({ agentVersion: 4 });
    const session = await platform.createSession(NEW_SESSION);
    assert.deepEqual(await platform.getSession(session.id), session);
    assert.equal(session.status, "idle");
    assert.equal(session.agentVersion, 4);
    assert.equal(session.budgetCents, 500);
    assert.deepEqual(session.vaultIds, ["vlt_1"]);
    const pinned = await platform.createSession({ ...NEW_SESSION, agentVersion: 2 });
    assert.equal(pinned.agentVersion, 2);
    await assert.rejects(platform.createSession({ ...NEW_SESSION, budgetCents: 0 }), RangeError);
  });

  test("a stream carries only what happens after it opens; previews never reach the history", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [{ kind: "agentMessage", text: "Before" }]);
    const live = await platform.streamEvents(id, { previews: true });
    const plain = await platform.streamEvents(id);
    platform.emit(id, [
      { kind: "status", status: "running" },
      { eventId: "sevt_x", kind: "previewStart" },
      { eventId: "sevt_x", index: 0, kind: "previewDelta", text: "Aft" },
      { kind: "agentMessage", text: "After" },
      { kind: "idle", stopReason: { kind: "endTurn" } },
    ]);
    assert.deepEqual(await take(live, 5), [
      "status",
      "previewStart",
      "previewDelta",
      "agentMessage",
      "idle",
    ]);
    assert.deepEqual(await take(plain, 3), ["status", "agentMessage", "idle"]);
    assert.deepEqual(await kindsOf(platform.listEvents(id)), [
      "agentMessage",
      "status",
      "agentMessage",
      "idle",
    ]);
    assert.deepEqual(await kindsOf(platform.listEvents(id, { order: "desc" })), [
      "idle",
      "agentMessage",
      "status",
      "agentMessage",
    ]);
  });

  test("what is sent is kept, echoed, and answered by the script", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.respond((_sessionId, event) =>
      event.kind === "message"
        ? [
            { kind: "status", status: "running" },
            { kind: "agentMessage", text: `You said ${event.text}` },
            { costCents: 9, kind: "usage" },
            { kind: "idle", stopReason: { kind: "endTurn" } },
          ]
        : [],
    );
    const live = await platform.streamEvents(id);
    const ids = await platform.sendEvents(id, [
      { kind: "system", text: "Notes" },
      { kind: "message", text: "hi" },
    ]);
    assert.equal(ids.length, 2);
    assert.deepEqual(platform.sent(id), [
      { kind: "system", text: "Notes" },
      { kind: "message", text: "hi" },
    ]);
    assert.deepEqual(await take(live, 8), [
      "systemMessage",
      "systemMessage",
      "userMessage",
      "userMessage",
      "status",
      "agentMessage",
      "usage",
      "idle",
    ]);
    const history = await collect(platform.listEvents(id));
    assert.deepEqual(
      history.flatMap((event) => (event.kind === "userMessage" ? [event.id] : [])),
      [ids[1]],
    );
    assert.equal(
      history.some((event) => event.kind === "agentMessage" && event.text === "You said hi"),
      true,
    );
    const session = await platform.getSession(id);
    assert.equal(session?.status, "idle");
    assert.equal(session?.costCents, 9);
  });

  test("a sent event streams queued, then processed, under one id; the history keeps one", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    const live = await platform.streamEvents(id);
    const [messageId, resultId] = await platform.sendEvents(id, [
      { kind: "message", text: "hi" },
      { isError: false, kind: "customToolResult", text: "Done", toolUseId: "sevt_tool" },
    ]);
    const streamed: [string, boolean][] = [];
    for await (const event of live) {
      if ("id" in event) {
        streamed.push([event.id, event.processedAt === null]);
      }
      if (streamed.length === 3) {
        break;
      }
    }
    assert.deepEqual(streamed, [
      [messageId, true],
      [messageId, false],
      [resultId, false],
    ]);
    const history = await collect(platform.listEvents(id));
    assert.deepEqual(
      history.map((event) => ("id" in event ? [event.id, event.processedAt === null] : [])),
      [
        [messageId, false],
        [resultId, false],
      ],
    );
  });

  test("the agent's side can name an event's id and time, to replay or hold one queued", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    const live = await platform.streamEvents(id);
    platform.emit(id, [
      { id: "sevt_queued", kind: "userMessage", processedAt: null, text: "Later" },
      {
        id: "sevt_queued",
        kind: "userMessage",
        processedAt: "2026-11-08T10:00:00Z",
        text: "Later",
      },
    ]);
    const streamed: (string | null)[] = [];
    for await (const event of live) {
      streamed.push("processedAt" in event ? event.processedAt : null);
      if (streamed.length === 2) {
        break;
      }
    }
    assert.deepEqual(streamed, [null, "2026-11-08T10:00:00Z"]);
    assert.deepEqual(await collect(platform.listEvents(id)), [
      {
        id: "sevt_queued",
        kind: "userMessage",
        processedAt: "2026-11-08T10:00:00Z",
        text: "Later",
      },
    ]);
  });

  test("a session waiting on us takes only settle events, until they answer what it asked", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [
      { kind: "status", status: "running" },
      { kind: "idle", stopReason: { eventIds: ["sevt_a", "sevt_b"], kind: "requiresAction" } },
    ]);
    const newWork: AgentUserEvent[] = [
      { kind: "message", text: "hi" },
      { kind: "system", text: "Notes" },
    ];
    for (const event of newWork) {
      assert.equal(await failureOf(platform.sendEvents(id, [event])), "rejected");
    }
    assert.equal(
      await failureOf(
        platform.sendEvents(id, [
          { kind: "toolConfirmation", result: "allow", toolUseId: "sevt_a" },
          { kind: "message", text: "and then" },
        ]),
      ),
      "rejected",
    );
    assert.deepEqual(platform.sent(id), []);
    await platform.sendEvents(id, [
      { kind: "toolConfirmation", result: "allow", toolUseId: "sevt_a" },
    ]);
    assert.equal(
      await failureOf(platform.sendEvents(id, [{ kind: "message", text: "hi" }])),
      "rejected",
    );
    await platform.sendEvents(id, [
      { isError: false, kind: "customToolResult", text: "Done", toolUseId: "sevt_b" },
    ]);
    await platform.sendEvents(id, [{ kind: "message", text: "hi" }]);
    assert.equal(platform.sent(id).length, 3);
  });

  test("a session paused at its budget drops an interrupt unseen; only a raised budget resumes it", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [
      { kind: "status", status: "running" },
      { costCents: 500, kind: "usage" },
      { kind: "idle", stopReason: { kind: "budgetReached" } },
    ]);
    assert.equal(
      await failureOf(platform.sendEvents(id, [{ kind: "message", text: "more" }])),
      "rejected",
    );
    const before = await kindsOf(platform.listEvents(id));
    await platform.sendEvents(id, [{ kind: "interrupt" }]);
    assert.deepEqual(await kindsOf(platform.listEvents(id)), before);

    assert.equal(await failureOf(platform.updateSession(id, { budgetCents: 500 })), "rejected");
    const paused = await platform.getSession(id);
    assert.equal(paused?.budgetCents, 500);
    const raised = await platform.updateSession(id, { budgetCents: 900 });
    assert.equal(raised.budgetCents, 900);
    assert.equal(raised.status, "running");
    await platform.sendEvents(id, [{ kind: "message", text: "more" }]);
  });

  test("an update changes only what it names; metadata merges, null removing a key", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession({ ...NEW_SESSION, metadata: { a: "1", b: "2" } });
    const updated = await platform.updateSession(id, { metadata: { a: null, c: "3" } });
    assert.deepEqual(updated.metadata, { b: "2", c: "3" });
    assert.equal(updated.title, "Ask");
    assert.equal(updated.budgetCents, 500);
    const renamed = await platform.updateSession(id, { title: "Renamed" });
    assert.equal(renamed.title, "Renamed");
    assert.equal(
      await failureOf(platform.updateSession("sesn_missing", { title: "x" })),
      "notFound",
    );
  });

  test("a vault holds one bearer per MCP server, rotated in place", async () => {
    const platform = createFakeAgentPlatform();
    const vault = await platform.createVault({ displayName: "Thread", metadata: { as: "1" } });
    const server = { mcpServerUrl: "https://www.dataembed.test/api/mcp" };
    const credentialId = await platform.putCredential(vault.id, { ...server, token: "dea_one" });
    assert.equal(
      await failureOf(platform.putCredential(vault.id, { ...server, token: "dea_dup" })),
      "conflict",
    );
    await platform.updateCredential(vault.id, credentialId, "dea_two");
    assert.deepEqual(platform.credentials(vault.id), [
      { id: credentialId, ...server, token: "dea_two" },
    ]);
    assert.equal(
      await failureOf(platform.updateCredential(vault.id, "vcrd_missing", "dea_three")),
      "notFound",
    );
    assert.equal(await platform.deleteVault(vault.id), "deleted");
    assert.equal(await platform.deleteVault(vault.id), "gone");
    assert.equal(
      await failureOf(platform.putCredential(vault.id, { ...server, token: "dea_one" })),
      "notFound",
    );
  });

  test("a signed webhook delivery reads back; an altered or wrongly keyed one doesn't", () => {
    const platform = createFakeAgentPlatform();
    const event: AgentWebhookEvent = {
      change: "idled",
      createdAt: "2026-11-08T10:00:00Z",
      id: "whe_1",
      kind: "session",
      sessionId: "sesn_1",
    };
    const { body, headers } = platform.signWebhook(event, "whsec_key");
    assert.deepEqual(platform.unwrapWebhook(body, headers, "whsec_key"), event);
    const unverified: [string, string][] = [
      [`${body} `, "whsec_key"],
      [body, "whsec_other"],
    ];
    for (const [sentBody, key] of unverified) {
      assert.equal(
        unwrapFailure(() => platform.unwrapWebhook(sentBody, headers, key)),
        "unauthorized",
      );
    }
  });

  test("an aborted or deleted stream ends", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    const aborted = new AbortController();
    const live = await platform.streamEvents(id, { signal: aborted.signal });
    const ending = kindsOf(live);
    platform.emit(id, [{ kind: "agentMessage", text: "One" }]);
    aborted.abort();
    assert.deepEqual(await ending, ["agentMessage"]);

    const onDelete = kindsOf(await platform.streamEvents(id));
    assert.equal(await platform.deleteSession(id), "deleted");
    assert.deepEqual(await onDelete, []);
  });

  test("an archived session takes no events; a running one can't be deleted", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [{ kind: "status", status: "running" }]);
    assert.equal(await failureOf(platform.deleteSession(id)), "conflict");
    platform.emit(id, [{ kind: "idle", stopReason: { kind: "endTurn" } }]);
    await platform.archiveSession(id);
    const archived = await platform.getSession(id);
    assert.notEqual(archived?.archivedAt, null);
    assert.equal(
      await failureOf(platform.sendEvents(id, [{ kind: "message", text: "hi" }])),
      "conflict",
    );
    assert.equal(await platform.deleteSession(id), "deleted");
    assert.equal(await platform.deleteSession(id), "gone");
  });

  test("a session it doesn't have is null, or not found", async () => {
    const platform = createFakeAgentPlatform();
    assert.equal(await platform.getSession("sesn_missing"), null);
    assert.equal(
      await failureOf(platform.sendEvents("sesn_missing", [{ kind: "interrupt" }])),
      "notFound",
    );
    assert.equal(await failureOf(platform.streamEvents("sesn_missing")), "notFound");
    assert.equal(await failureOf(platform.archiveSession("sesn_missing")), "notFound");
    assert.equal(await failureOf(collect(platform.listEvents("sesn_missing"))), "notFound");
  });
});
