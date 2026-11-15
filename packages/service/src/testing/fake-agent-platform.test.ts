/** The fake holds to eve's contract, so a test written against it holds for the real one. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";

import type { AgentCaller, AgentPlatformFailure, AgentStreamEvent } from "../agent/platform";
import { AgentPlatformError } from "../agent/platform";
import type { FakeHookCall } from "./fake-agent-platform";
import { createFakeAgentPlatform, replyLines } from "./fake-agent-platform";

const callerOf = (eveSessionNumber = 1): AgentCaller => ({
  agentSessionId: randomUUID(),
  eveSessionNumber,
  organizationId: randomUUID(),
  userId: "user-1",
});

const failureOf = async (work: Promise<unknown>): Promise<AgentPlatformFailure | "none"> => {
  try {
    await work;
  } catch (error) {
    assert.ok(error instanceof AgentPlatformError, String(error));
    return error.failure;
  }
  return "none";
};

const read = async (events: AsyncIterable<AgentStreamEvent>, count = Infinity) => {
  const seen: string[] = [];
  for await (const event of events) {
    seen.push(`${event.meta.position.line}.${event.meta.position.index} ${event.type}`);
    if (seen.length === count) {
      break;
    }
  }
  return seen;
};

/** An aborted stream stops at the tail: it reads what is recorded so far. */
const recorded = (startIndex = 0) => ({ signal: AbortSignal.abort(), startIndex });

describe("the fake eve platform", () => {
  test("a create is keyed by its caller's numbered session, so a retry answers the same one", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const first = await platform.createSession(caller, { text: "Hi" });
    assert.deepEqual(await platform.createSession(caller, { text: "Hi" }), first);
    const next = await platform.createSession({ ...caller, eveSessionNumber: 2 }, { text: "Hi" });
    assert.notEqual(next.sessionId, first.sessionId);
    assert.equal(platform.sessionFor(caller.agentSessionId, 1), first.sessionId);
    assert.equal(platform.sessionFor(caller.agentSessionId, 2), next.sessionId);
    assert.deepEqual(platform.session(first.sessionId).sent, [{ text: "Hi" }]);
  });

  test("a message is answered with its delivery's id, the one its turn records as consumed", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { deliveryId, sessionId } = await platform.createSession(caller, { text: "Hi" });
    const steered = await platform.send(caller, sessionId, { text: "Also this" });
    const consumed = platform
      .session(sessionId)
      .events.flatMap((event) =>
        event.type === "delivery.consumed" ? [event.data.deliveryId] : [],
      );
    assert.deepEqual(consumed, [deliveryId, steered]);
  });

  test("a message starts a turn, or steers the running one; a script answers it", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { sessionId: session } = await platform.createSession(caller, { text: "Hi" });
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
    const { sessionId: session } = await platform.createSession(caller, { text: "Hi" });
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
    const { sessionId: session } = await platform.createSession(caller, { text: "Hi" });
    const stop = new AbortController();
    const following = read(platform.stream(caller, session, { signal: stop.signal }));
    stop.abort();
    const seen = await following;
    assert.equal(seen.length, 3);
  });

  test("an ended session takes nothing more, and ending it again is gone", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { sessionId: session } = await platform.createSession(caller, { text: "Hi" });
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
    const { sessionId: session } = await platform.createSession(caller, { text: "Hi" });
    assert.deepEqual(
      calls.map(({ event, position }) => `${position.line}.${position.index} ${event.type}`),
      ["0.0 session.started", "1.0 turn.started", "1.1 delivery.consumed"],
    );
    const [first] = calls;
    assert.equal(first?.eveSessionId, session);
    assert.deepEqual(first?.auth.attributes, {
      agentSessionId: caller.agentSessionId,
      eveSessionNumber: "3",
      organizationId: caller.organizationId,
    });
    assert.equal(first?.auth.principalId, caller.userId);
  });

  test("a failure set for the next call fails it, and only it", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    platform.failNext("unavailable");
    assert.equal(await failureOf(platform.createSession(caller, { text: "Hi" })), "unavailable");
    const { sessionId } = await platform.createSession(caller, { text: "Hi" });
    platform.failNext("unavailable");
    const sending = platform.send(caller, sessionId, { text: "Again" });
    assert.equal(await failureOf(sending), "unavailable");
  });

  test("a failure set after some events fails the next stream there, and no other call", async () => {
    const platform = createFakeAgentPlatform();
    const caller = callerOf();
    const { sessionId } = await platform.createSession(caller, { text: "Hi" });
    platform.failNext("unavailable", { afterEvents: 2 });
    await platform.send(caller, sessionId, { text: "Again" });
    const seen: string[] = [];
    const reading = (async () => {
      for await (const event of platform.stream(caller, sessionId, recorded())) {
        seen.push(event.type);
      }
    })();
    assert.equal(await failureOf(reading), "unavailable");
    assert.deepEqual(seen, ["session.started", "turn.started"]);
    const whole = await read(platform.stream(caller, sessionId, recorded()));
    assert.equal(whole.length, 4, "the stream after it reads whole");
  });
});
