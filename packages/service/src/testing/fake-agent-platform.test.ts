import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import type { AgentCaller, AgentPlatformFailure, EveStreamEvent } from "../agent/platform.ts";
import { AgentPlatformError } from "../agent/platform.ts";
import type { FakeHookCall } from "./fake-agent-platform.ts";
import { createFakeAgentPlatform, replyLines } from "./fake-agent-platform.ts";

const callerOf = (eveSessionNumber = 1) =>
  ({
    agentSessionId: randomUUID(),
    eveSessionNumber,
    userId: "user-1",
    workspaceId: randomUUID(),
  }) satisfies AgentCaller;

const failureOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof AgentPlatformError, String(error));

    return error.failure;
  }

  return "none" satisfies AgentPlatformFailure | "none";
};

const read = async (events: AsyncIterable<EveStreamEvent>, count = Infinity) => {
  const seen: string[] = [];

  for await (const event of events) {
    seen.push(`${event.meta.position.line}.${event.meta.position.index} ${event.type}`);

    if (seen.length === count) {
      break;
    }
  }

  return seen;
};

const recorded = (startIndex = 0) => ({ signal: AbortSignal.abort(), startIndex });

describe("the fake eve platform", () => {
  test("a create is keyed by its caller's numbered session, so a retry answers the same one", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const first = await platform.createEveSession(caller, { text: "Hi" });
    assert.deepEqual(await platform.createEveSession(caller, { text: "Hi" }), first);

    const next = await platform.createEveSession(
      { ...caller, eveSessionNumber: 2 },
      { text: "Hi" },
    );

    assert.notEqual(next.eveSessionId, first.eveSessionId);
    assert.equal(platform.sessionFor(caller.agentSessionId, 1), first.eveSessionId);
    assert.equal(platform.sessionFor(caller.agentSessionId, 2), next.eveSessionId);
    assert.deepEqual(platform.session(first.eveSessionId).sent, [{ text: "Hi" }]);
  });

  test("a message is answered with its delivery's id, the one its turn records as consumed", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { deliveryId, eveSessionId } = await platform.createEveSession(caller, { text: "Hi" });
    const steered = await platform.send(caller, eveSessionId, { text: "Also this" });

    const consumed = platform
      .session(eveSessionId)
      .events.flatMap((event) =>
        event.type === "delivery.consumed" ? [event.data.deliveryId] : [],
      );

    assert.deepEqual(consumed, [deliveryId, steered]);
  });

  test("a message starts a turn, or steers the running one; a script answers it", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { eveSessionId: session } = await platform.createEveSession(caller, { text: "Hi" });
    await platform.send(caller, session, { text: "Also this" });
    platform.respond((message, turnId) => replyLines(`You said: ${message.text}`, turnId));
    const events = platform.session(session).events.map((event) => event.type);
    assert.deepEqual(events, [
      "session.started",
      "turn.started",
      "delivery.consumed",
      "delivery.consumed",
    ]);
    await platform.cancel(caller, session);
    await platform.send(caller, session, { text: "Hello" });
    assert.deepEqual(await read(platform.stream(caller, session, recorded(3))), [
      "3.0 turn.settled",
      "4.0 turn.started",
      "4.1 delivery.consumed",
      "5.0 content.completed",
      "6.0 turn.settled",
    ]);
    assert.equal(platform.session(session).cancels, 1);
  });

  test("a stream reads from its line and follows until the session ends; progress takes a line", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { eveSessionId: session } = await platform.createEveSession(caller, { text: "Hi" });
    const following = read(platform.stream(caller, session, { startIndex: -1 }));
    platform.progress(session, {
      data: { delta: "Th", kind: "text", partId: "part_1" },
      type: "content.delta",
    });
    await platform.record(session, replyLines("There", "turn_x")[0] ?? []);
    await platform.expire(session);
    assert.deepEqual(await following, [
      "1.0 turn.started",
      "1.1 delivery.consumed",
      "2.0 content.delta",
      "3.0 content.completed",
      "4.0 session.ended",
    ]);
    assert.deepEqual(await read(platform.stream(caller, session), 1), ["0.0 session.started"]);
  });

  test("an abort ends a stream that is following", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { eveSessionId: session } = await platform.createEveSession(caller, { text: "Hi" });
    const stop = new AbortController();
    const following = read(platform.stream(caller, session, { signal: stop.signal }));
    stop.abort();
    const seen = await following;
    assert.equal(seen.length, 3);
  });

  test("an ended session takes nothing more, and ending it again is gone", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { eveSessionId: session } = await platform.createEveSession(caller, { text: "Hi" });
    assert.equal(await platform.end(caller, session), "ended");
    assert.equal(await platform.end(caller, session), "gone");
    assert.equal(await platform.end(caller, "sess_unknown"), "gone");
    assert.equal(await failureOf(platform.send(caller, session, { text: "Hi" })), "ended");
    assert.equal(await failureOf(platform.cancel(caller, session)), "ended");
    assert.equal(platform.session(session).ended, true);
  });

  test("each fact reaches the hook after its line is saved, with the session's caller", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf(3);
    const calls: FakeHookCall[] = [];
    platform.onFact(async (call) => {
      calls.push(call);
      await Promise.resolve();
    });
    const { eveSessionId: session } = await platform.createEveSession(caller, { text: "Hi" });
    assert.deepEqual(
      calls.map(({ event, position }) => `${position.line}.${position.index} ${event.type}`),
      ["0.0 session.started", "1.0 turn.started", "1.1 delivery.consumed"],
    );
    const [first] = calls;
    assert.equal(first?.eveSessionId, session);
    assert.deepEqual(first?.auth.attributes, {
      agentSessionId: caller.agentSessionId,
      eveSessionNumber: "3",
      workspaceId: caller.workspaceId,
    });
    assert.equal(first?.auth.principalId, caller.userId);
  });

  test("a failure set for the next call fails it, and only it", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    platform.failNext("unavailable");
    assert.equal(await failureOf(platform.createEveSession(caller, { text: "Hi" })), "unavailable");
    const { eveSessionId } = await platform.createEveSession(caller, { text: "Hi" });
    platform.failNext("unavailable");
    const sending = platform.send(caller, eveSessionId, { text: "Again" });
    assert.equal(await failureOf(sending), "unavailable");
  });
});
