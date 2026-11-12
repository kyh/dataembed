import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { THREAD_EVENTS_READY, threadEventSchema } from "@repo/contract/agent/thread-event-schema";
import type { ThreadEvent } from "@repo/contract/agent/thread-event-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { member } from "@repo/db/drizzle-schema-auth";

import { createAgentSession, fakeEveRuntime } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { replyLines } from "../testing/fake-agent-platform";
import type { SignedUpPerson } from "../testing/people";
import { removePeople, signUp } from "../testing/people";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import type { AgentPlatform } from "./platform";
import { openThreadRelay, serveThreadEvents } from "./relay";
import type { AgentRuntime } from "./runtime";
import { sendThreadMessage, startThread } from "./sessions";
import { archiveThreadEvents } from "./thread-archive";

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

const textsOf = (events: readonly ThreadEvent[]) =>
  events.flatMap((event) => (event.kind === "message" ? [event.text] : []));

const saidSoFar = (frames: readonly Frame[]) => textsOf(eventsOf(frames));

after(async () => {
  await closeTestPools();
});

describe("the relay", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;

  const started = async (message = "Hi") => {
    const thread = await startThread(runtime, fixture.workspace, fixture.slug, { message });
    return thread.id;
  };

  const say = (thread: string, message: string) =>
    sendThreadMessage(runtime, fixture.workspace, { message, thread });

  before(async () => {
    fixture = await createTestWorkspace("Rhea");
  });

  beforeEach(() => {
    ({ platform: fake, runtime } = fakeEveRuntime());
    fake.respond((message, turnId) => replyLines(`You said: ${message.text}`, turnId));
  });

  after(async () => {
    await fixture.remove();
  });

  test("history first, then ready, then what happens live, each recorded event once, under its cursor", async () => {
    const thread = await started();
    const body = openThreadRelay(fake, thread);
    const reading = readFrames(
      body,
      (frames) => eventsOf(frames).filter((event) => event.kind === "status").length === 4,
    );
    await nextTurn();
    const row = await db.query.agentSession.findFirst({ where: { id: thread } });
    const eveSessionId = row?.eveSessionId ?? "";
    fake.respond((message, turnId) => {
      fake.progress(eveSessionId, {
        data: { delta: "You", kind: "text", partId: `part_${turnId}` },
        type: "content.delta",
      });
      return replyLines(`You said: ${message.text}`, turnId);
    });
    await say(thread, "More");
    const frames = await reading;
    const ready = frames.findIndex(isReady);
    assert.deepEqual(saidSoFar(frames.slice(0, ready)), ["Hi", "You said: Hi"]);
    const live = eventsOf(frames.slice(ready + 1));
    assert.deepEqual(
      live.map((event) => event.kind),
      ["status", "message", "textStart", "textDelta", "message", "status"],
    );
    for (const frame of frames.filter(
      (candidate) => candidate.data !== null && !isReady(candidate),
    )) {
      const event = threadEventSchema.parse(JSON.parse(frame.data ?? ""));
      const recorded = event.kind !== "textStart" && event.kind !== "textDelta";
      assert.equal(frame.id !== null, recorded, event.kind);
      assert.match(frame.id ?? "1.0.0", /^1\.\d+\.\d+$/u);
    }
  });

  test("a reconnect resumes after the last event the browser got", async () => {
    const thread = await started();
    await say(thread, "Two");
    const all = await readFrames(openThreadRelay(fake, thread), (frames) => frames.some(isReady));
    const firstAnswer = all.find((frame) => frame.data?.includes("You said: Hi"));
    assert.ok(firstAnswer?.id);
    const resumed = await readFrames(
      openThreadRelay(fake, thread, { lastEventId: firstAnswer.id }),
      (frames) => frames.some(isReady),
    );
    assert.deepEqual(saidSoFar(resumed), ["Two", "You said: Two"]);
    const unknown = await readFrames(
      openThreadRelay(fake, thread, { lastEventId: "sevt_from_before" }),
      (frames) => frames.some(isReady),
    );
    assert.deepEqual(saidSoFar(unknown), ["Hi", "You said: Hi", "Two", "You said: Two"]);
  });

  test("it follows the thread into its next eve session", async () => {
    const thread = await started();
    const body = openThreadRelay(fake, thread, { pollMs: 10 });
    const reading = readFrames(body, (frames) => saidSoFar(frames).includes("You said: Later"));
    await nextTurn();
    const row = await db.query.agentSession.findFirst({ where: { id: thread } });
    await fake.expire(row?.eveSessionId ?? "");
    await say(thread, "Later");
    const frames = await reading;
    assert.deepEqual(saidSoFar(frames), ["Hi", "You said: Hi", "Later", "You said: Later"]);
    assert.ok(frames.some((frame) => frame.id?.startsWith("2.")));
  });

  test("it closes on its own in time, or once the thread is gone, so the browser reconnects", async () => {
    const thread = await started();
    const timedOut = await readFrames(openThreadRelay(fake, thread, { maxMs: 50 }), () => false);
    assert.ok(timedOut.some(isReady));

    const body = openThreadRelay(fake, thread);
    const reading = readFrames(body, () => false);
    await nextTurn();
    const [row] = await db
      .update(agentSession)
      .set({ deletedAt: new Date() })
      .where(eq(agentSession.id, thread))
      .returning();
    assert.ok(row?.eveSessionId);
    await fake.end(fake.session(row.eveSessionId).caller, row.eveSessionId);
    const frames = await reading;
    assert.ok(frames.some(isReady));
  });
});

describe("serving the relay", { skip: dbSuiteSkip }, () => {
  let ida: SignedUpPerson;
  let mia: SignedUpPerson;
  let oz: SignedUpPerson;
  let platform: AgentPlatform;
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
    await response.body?.cancel();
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
    ({ platform } = fakeEveRuntime());
    threadId = await createAgentSession(ida.organizationId, ida.id);
    await archiveThreadEvents({ id: threadId, organizationId: ida.organizationId }, [
      {
        at: { index: 0, line: 3, session: 1 },
        event: { id: "1:part_1", kind: "message", role: "agent", text: "Hello Ida" },
      },
    ]);
  });

  after(async () => {
    await removePeople([ida.id, mia.id, oz.id]);
  });

  test("streams the thread to the person who started it, signed in", async () => {
    const response = await serve(ida, threadId);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^text\/event-stream/u);
    assert.ok(response.body);
    const frames = await readFrames(response.body, (read) => read.some(isReady));
    assert.deepEqual(saidSoFar(frames), ["Hello Ida"]);
    assert.equal(frames[0]?.id, "1.3.0");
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
