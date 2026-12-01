import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { getEventMeta } from "@orpc/server";
import type { ThreadStreamEvent } from "@repo/contract/thread/thread-event-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";
import { members } from "@repo/db/drizzle-schema-auth";

import type { AgentPlatform } from "../agent/platform.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { createORPCContext } from "../orpc-context.ts";
import { createAgentSession, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { replyLines } from "../testing/fake-agent-platform.ts";
import type { SignedUpPerson } from "../testing/people.ts";
import { removePeople, signUp } from "../testing/people.ts";
import { routerClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { resolveWorkspace } from "../workspace/resolve-workspace.ts";
import { followThread, relayThread } from "./relay.ts";
import { archiveThreadEvents } from "./thread-archive.ts";
import { sendThreadMessage, startThread } from "./threads.ts";

interface Streamed {
  event: ThreadStreamEvent;
  id: string | undefined;
}

const readUntil = async (
  stream: AsyncIterable<ThreadStreamEvent>,
  done: (read: readonly Streamed[]) => boolean,
) => {
  const read: Streamed[] = [];

  for await (const event of stream) {
    read.push({ event, id: getEventMeta(event)?.id });

    if (done(read)) {
      break;
    }
  }

  return read;
};

const isCaughtUp = ({ event }: Streamed) => event.kind === "caughtUp";

const caughtUp = (read: readonly Streamed[]) => read.some(isCaughtUp);

const textsOf = (read: readonly Streamed[]) =>
  read.flatMap(({ event }) => (event.kind === "message" ? [event.text] : []));

const principalOf = async (person: { headers: Headers } | null) => {
  const { principal } = await createORPCContext({ headers: person?.headers ?? new Headers() });

  return principal;
};

after(async () => {
  await closeTestPools();
});

describe("the relay", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;

  const started = async (message = "Hi") => {
    const { thread } = await startThread(runtime, fixture.workspace, { message });

    return thread.id;
  };

  const say = async (threadId: string, message: string) =>
    await sendThreadMessage(runtime, fixture.workspace, { message, threadId });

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

  test("history first, then caught up, then what happens live, each recorded event once, under its cursor", async () => {
    const thread = await started();

    const reading = readUntil(
      relayThread(fake, thread),
      (read) => read.filter(({ event }) => event.kind === "status").length === 4,
    );

    await nextTurn();
    const row = await db.query.agentSessions.findFirst({ where: { id: thread } });
    const eveSessionId = row?.eveSessionId ?? "";
    fake.respond((message, turnId) => {
      fake.progress(eveSessionId, {
        data: { delta: "You", kind: "text", partId: `part_${turnId}` },
        type: "content.delta",
      });

      return replyLines(`You said: ${message.text}`, turnId);
    });
    await say(thread, "More");
    const read = await reading;
    const ready = read.findIndex(isCaughtUp);
    assert.deepEqual(textsOf(read.slice(0, ready)), ["Hi", "You said: Hi"]);
    assert.deepEqual(
      read.slice(ready + 1).map(({ event }) => event.kind),
      ["status", "message", "textStart", "textDelta", "message", "status"],
    );

    for (const { event, id } of read.filter((streamed) => !isCaughtUp(streamed))) {
      const recorded = event.kind !== "textStart" && event.kind !== "textDelta";
      assert.equal(id !== undefined, recorded, event.kind);
      assert.match(id ?? "1.0.0", /^1\.\d+\.\d+$/u);
    }
  });

  test("a reconnect resumes after the last event the browser got", async () => {
    const thread = await started();
    await say(thread, "Two");
    const all = await readUntil(relayThread(fake, thread), caughtUp);

    const firstAnswer = all.find(
      ({ event }) => event.kind === "message" && event.text === "You said: Hi",
    );

    assert.ok(firstAnswer !== undefined && firstAnswer.id !== undefined && firstAnswer.id !== "");

    const resumed = await readUntil(
      relayThread(fake, thread, { lastEventId: firstAnswer.id }),
      caughtUp,
    );

    assert.deepEqual(textsOf(resumed), ["Two", "You said: Two"]);

    const unknown = await readUntil(
      relayThread(fake, thread, { lastEventId: "sevt_from_before" }),
      caughtUp,
    );

    assert.deepEqual(textsOf(unknown), ["Hi", "You said: Hi", "Two", "You said: Two"]);
  });

  test("it follows the thread into its next eve session", async () => {
    const thread = await started();

    const reading = readUntil(relayThread(fake, thread, { pollMs: 10 }), (read) =>
      textsOf(read).includes("You said: Later"),
    );

    await nextTurn();
    const row = await db.query.agentSessions.findFirst({ where: { id: thread } });
    await fake.expire(row?.eveSessionId ?? "");
    await say(thread, "Later");
    const read = await reading;
    assert.deepEqual(textsOf(read), ["Hi", "You said: Hi", "Later", "You said: Later"]);
    assert.ok(read.some(({ id }) => id?.startsWith("2.") === true));
  });

  test("it ends once its signal aborts, or once the thread is gone", async () => {
    const thread = await started();
    const leaving = new AbortController();

    const left = await readUntil(relayThread(fake, thread, { signal: leaving.signal }), (read) => {
      if (caughtUp(read)) {
        leaving.abort();
      }

      return false;
    });

    assert.ok(caughtUp(left));

    const reading = readUntil(relayThread(fake, thread), () => false);
    await nextTurn();

    const [row] = await db
      .update(agentSessions)
      .set({ deletedAt: new Date() })
      .where(eq(agentSessions.id, thread))
      .returning();

    assert.ok(
      row !== undefined &&
        row.eveSessionId !== undefined &&
        row.eveSessionId !== null &&
        row.eveSessionId !== "",
    );
    await fake.end(fake.session(row.eveSessionId).caller, row.eveSessionId);
    assert.ok(caughtUp(await reading));
  });
});

describe("following a thread", { skip: dbSuiteSkip }, () => {
  let ida: SignedUpPerson;
  let mia: SignedUpPerson;
  let oz: SignedUpPerson;
  let platform: AgentPlatform;
  let threadId = "";

  const follow = async (on: AgentPlatform | null, thread = threadId) =>
    await followThread(
      on && {
        background: () => {},
        platform: on,
      },
      await resolveWorkspace(await principalOf(ida), ida.slug),
      thread,
      {},
    );

  const asked = async (person: { headers: Headers } | null, thread = threadId) =>
    await routerClientFor(await principalOf(person)).threads.events({
      threadId: thread,
      workspace: ida.slug,
    });

  before(async () => {
    ida = await signUp("Ida");
    mia = await signUp("Mia");
    oz = await signUp("Oz");
    await db.insert(members).values({
      createdAt: new Date(),
      id: randomUUID(),
      role: "member",
      userId: mia.id,
      workspaceId: ida.workspaceId,
    });
    ({ platform } = fakeEveRuntime());
    threadId = await createAgentSession(ida.workspaceId, ida.id);
    await archiveThreadEvents({ id: threadId, workspaceId: ida.workspaceId }, [
      {
        at: { index: 0, line: 3, session: 1 },
        event: { id: "1:part_1", kind: "message", role: "agent", text: "Hello Ida" },
      },
    ]);
  });

  after(async () => {
    await removePeople([ida.id, mia.id, oz.id]);
  });

  test("streams the thread to the person who started it", async () => {
    const read = await readUntil(await follow(platform), caughtUp);
    assert.deepEqual(textsOf(read), ["Hello Ida"]);
    assert.equal(read[0]?.id, "1.3.0");
  });

  test("anyone else is refused before anything streams: no session, not a member, another member's or no thread", async () => {
    await assert.rejects(asked(null), hasCode("UNAUTHORIZED"));
    await assert.rejects(asked(oz), hasCode("FORBIDDEN"));
    await assert.rejects(asked(mia), hasCode("NOT_FOUND"));
    await assert.rejects(asked(ida, "not-a-thread"), hasCode("BAD_REQUEST"));
    await assert.rejects(asked(ida, randomUUID()), hasCode("NOT_FOUND"));
  });

  test("a thread deleted, or AI turned off, isn't streamed", async () => {
    await assert.rejects(follow(null), hasCode("PRECONDITION_FAILED"));
    await db
      .update(agentSessions)
      .set({ deletedAt: new Date() })
      .where(eq(agentSessions.id, threadId));
    await assert.rejects(follow(platform), hasCode("NOT_FOUND"));
  });
});
