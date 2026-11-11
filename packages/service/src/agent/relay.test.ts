import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { THREAD_EVENTS_READY, threadEventSchema } from "@repo/contract/agent/thread-event-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";

import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, signUp } from "../testing/people";
import { closeTestPools } from "../testing/workspace-fixture";
import type { AgentPlatform } from "./platform";
import { openThreadRelay, serveThreadEvents } from "./relay";

interface Frame {
  data: string | null;
  event: string | null;
  id: string | null;
}

const parseFrame = (block: string): Frame | null => {
  const frame: Frame = { data: null, event: null, id: null };
  let fields = 0;
  for (const line of block.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    const field = line.slice(0, colon);
    const value = line.slice(colon + 1).trimStart();
    if (field === "data" || field === "event" || field === "id") {
      frame[field] = value;
      fields += 1;
    }
  }
  return fields > 0 && (frame.data !== null || frame.event !== null) ? frame : null;
};

const readFrames = async (
  body: ReadableStream<Uint8Array>,
  done: (frames: readonly Frame[]) => boolean,
) => {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  const frames: Frame[] = [];
  let buffer = "";
  while (!done(frames)) {
    const { done: ended, value } = await reader.read();
    if (ended) {
      break;
    }
    buffer += value;
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop() ?? "";
    for (const block of blocks) {
      const frame = parseFrame(block);
      if (frame) {
        frames.push(frame);
      }
    }
  }
  await reader.cancel();
  return frames;
};

const eventsOf = (frames: readonly Frame[]): ThreadEvent[] =>
  frames.flatMap((frame) =>
    frame.event === null && frame.data !== null
      ? [threadEventSchema.parse(JSON.parse(frame.data))]
      : [],
  );

const isReady = (frame: Frame) => frame.event === THREAD_EVENTS_READY;

const NEW_SESSION = {
  budgetCents: 500,
  mcpServerUrl: "https://www.dataembed.test/api/mcp",
  title: "Ask",
  vaultIds: ["vlt_1"],
};

const textsOf = (events: readonly ThreadEvent[]) =>
  events.flatMap((event) => (event.kind === "message" ? [event.text] : []));

describe("the relay", () => {
  test("history first, then ready, then what happens live, each recorded event with its id", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [
      { kind: "systemMessage", text: "Today is…" },
      { kind: "userMessage", text: "Hi" },
      { kind: "agentMessage", text: "Hello" },
    ]);
    const body = await openThreadRelay(platform, id);
    const reading = readFrames(body, (frames) => eventsOf(frames).length === 5);
    await nextTurn();
    platform.emit(id, [
      { kind: "status", status: "running" },
      { eventId: "sevt_next", kind: "previewStart" },
      { eventId: "sevt_next", index: 0, kind: "previewDelta", text: "Wor" },
    ]);
    const frames = await reading;
    const ready = frames.findIndex(isReady);
    assert.deepEqual(textsOf(eventsOf(frames.slice(0, ready))), ["Hi", "Hello"]);
    const live = eventsOf(frames.slice(ready + 1));
    assert.deepEqual(
      live.map((event) => event.kind),
      ["status", "textStart", "textDelta"],
    );
    for (const frame of frames.filter(
      (candidate) => candidate.data !== null && !isReady(candidate),
    )) {
      const event = threadEventSchema.parse(JSON.parse(frame.data ?? ""));
      assert.equal(frame.id, "id" in event ? event.id : null, event.kind);
    }
  });

  test("an event both in the history and live is sent once", async () => {
    const fake = createFakeAgentPlatform();
    const { id } = await fake.createSession(NEW_SESSION);
    // What happens between the stream opening and the history being read is in both.
    const racing: AgentPlatform = {
      ...fake,
      streamEvents: async (sessionId, options) => {
        const live = await fake.streamEvents(sessionId, options);
        fake.emit(sessionId, [{ kind: "agentMessage", text: "In between" }]);
        return live;
      },
    };
    const body = await openThreadRelay(racing, id);
    const reading = readFrames(body, (frames) => textsOf(eventsOf(frames)).includes("After"));
    await nextTurn();
    fake.emit(id, [{ kind: "agentMessage", text: "After" }]);
    assert.deepEqual(textsOf(eventsOf(await reading)), ["In between", "After"]);
  });

  test("a message sent while it relays shows once, though the platform echoes it twice", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    const body = await openThreadRelay(platform, id);
    const reading = readFrames(body, (frames) => textsOf(eventsOf(frames)).includes("Done"));
    await nextTurn();
    await platform.sendEvents(id, [{ kind: "message", text: "Go" }]);
    platform.emit(id, [{ kind: "agentMessage", text: "Done" }]);
    assert.deepEqual(textsOf(eventsOf(await reading)), ["Go", "Done"]);
  });

  test("a reconnect resumes after the last event the browser got, reading the history back only to it", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [
      { id: "sevt_a", kind: "userMessage", text: "One" },
      { id: "sevt_b", kind: "agentMessage", text: "Two" },
      { id: "sevt_c", kind: "agentMessage", text: "Three" },
    ]);
    let read = 0;
    const counting: AgentPlatform = {
      ...platform,
      listEvents: async function* listEvents(sessionId, options) {
        for await (const event of platform.listEvents(sessionId, options)) {
          read += 1;
          yield event;
        }
      },
    };
    const resumed = await readFrames(
      await openThreadRelay(counting, id, { lastEventId: "sevt_b" }),
      (frames) => frames.some(isReady),
    );
    assert.deepEqual(textsOf(eventsOf(resumed)), ["Three"]);
    assert.equal(read, 2, "Three, then Two, where it stops");
    const unknown = await readFrames(
      await openThreadRelay(platform, id, { lastEventId: "sevt_gone" }),
      (frames) => frames.some(isReady),
    );
    assert.deepEqual(textsOf(eventsOf(unknown)), ["One", "Two", "Three"], "all of it, by id");
  });

  test("a reconnect doesn't send again a message the browser saw queued once it is processed", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    platform.emit(id, [
      { id: "sevt_a", kind: "agentMessage", text: "One" },
      { id: "sevt_q", kind: "userMessage", processedAt: null, text: "Queued" },
      { id: "sevt_b", kind: "agentMessage", text: "Two" },
    ]);
    const body = await openThreadRelay(platform, id, { lastEventId: "sevt_b" });
    const reading = readFrames(body, (frames) => textsOf(eventsOf(frames)).includes("Three"));
    await nextTurn();
    platform.emit(id, [
      { id: "sevt_q", kind: "userMessage", text: "Queued" },
      { kind: "agentMessage", text: "Three" },
    ]);
    const frames = await reading;
    assert.deepEqual(textsOf(eventsOf(frames)), ["Three"]);
    assert.ok(
      frames.every((frame) => frame.id !== "sevt_q"),
      "Last-Event-ID never moves back",
    );
  });

  test("it closes on its own in time, so the browser reconnects", async () => {
    const platform = createFakeAgentPlatform();
    const { id } = await platform.createSession(NEW_SESSION);
    const frames = await readFrames(
      await openThreadRelay(platform, id, { maxMs: 50 }),
      () => false,
    );
    assert.ok(frames.some(isReady));
  });

  test("a session the platform doesn't have fails before anything is sent", async () => {
    await assert.rejects(openThreadRelay(createFakeAgentPlatform(), "sesn_missing"), {
      name: "AgentPlatformError",
    });
  });
});

describe("serving the relay", { skip: dbSuiteSkip }, () => {
  let ida: SignedUpPerson;
  let mia: SignedUpPerson;
  let oz: SignedUpPerson;
  let platform: FakeAgentPlatform;
  let threadId = "";

  const serve = (
    person: { headers: Headers } | null,
    thread: string,
    workspace = ida.slug,
    on: AgentPlatform | null = platform,
  ) =>
    serveThreadEvents(
      new Request("http://localhost/events", {
        headers: person?.headers ?? { authorization: "Bearer de_not_a_session" },
      }),
      { thread, workspace },
      on && {
        background: () => {
          // The relay starts no work that outlives its response.
        },
        platform: on,
      },
    );

  const statusOf = async (...args: Parameters<typeof serve>) => {
    const response = await serve(...args);
    return response.status;
  };

  before(async () => {
    ida = await signUp("Ida");
    mia = await signUp("Mia");
    oz = await signUp("Oz");
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: ida.organizationId,
      role: "member",
      userId: mia.id,
    });
    platform = createFakeAgentPlatform();
    const session = await platform.createSession(NEW_SESSION);
    platform.emit(session.id, [{ kind: "agentMessage", text: "Hello Ida" }]);
    threadId = await createAgentSession(ida.organizationId, ida.id);
    await db
      .update(agentSession)
      .set({ anthropicSessionId: session.id })
      .where(eq(agentSession.id, threadId));
  });

  after(async () => {
    await removePeople([ida.id, mia.id, oz.id]);
    await closeTestPools();
  });

  test("streams the thread to the person who started it, signed in", async () => {
    const response = await serve(ida, threadId);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/u);
    assert.ok(response.body);
    const frames = await readFrames(response.body, (read) => read.some(isReady));
    assert.deepEqual(textsOf(eventsOf(frames)), ["Hello Ida"]);
  });

  test("anyone else is refused: no session, not a member, another member's or no thread", async () => {
    assert.equal(await statusOf(null, threadId), 401);
    assert.equal(await statusOf(oz, threadId), 403);
    assert.equal(await statusOf(mia, threadId), 404);
    assert.equal(await statusOf(ida, "not-a-thread"), 404);
    assert.equal(await statusOf(ida, randomUUID()), 404);
  });

  test("a thread deleted, or AI turned off, isn't streamed", async () => {
    assert.equal(await statusOf(ida, threadId, ida.slug, null), 412);
    await db
      .update(agentSession)
      .set({ deletedAt: new Date() })
      .where(eq(agentSession.id, threadId));
    assert.equal(await statusOf(ida, threadId), 404);
  });
});
