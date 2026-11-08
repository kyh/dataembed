/** The fake holds to the platform's contract, so a test written against it holds for the real one. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { AgentPlatformError } from "../agent/platform";
import type { AgentEvent, AgentPlatformFailure } from "../agent/platform";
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
    assert.deepEqual(await take(live, 6), [
      "systemMessage",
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
