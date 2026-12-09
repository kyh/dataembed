import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { AGENT_UNAVAILABLE_MESSAGE } from "../agent/availability.ts";
import { THREAD_BUDGET_CENTS } from "../agent/budgets.ts";
import { sessionContext } from "../agent/eve-agent.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { setPluginEnabled } from "../plugin/plugins.ts";
import { createWorkspacePlugin, resetWorkspacePlugin } from "../plugin/workspace-plugins.ts";
import { agentSessionRow, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, hasCode, violatesCheck } from "../testing/errors.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { eveAuthOf, replyLines } from "../testing/fake-agent-platform.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { threadHistory } from "./thread-archive.ts";
import {
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
  THREAD_OUT_OF_BUDGET,
} from "./threads.ts";

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : "other";
  }

  return "resolved";
};

const PAGE = { currentPage: { object: "companies", page: "object" } };

const personMessageIds = async (threadId: string) => {
  const history = await threadHistory(threadId, null);

  return history.flatMap(({ event }) =>
    event.kind === "message" && event.role === "user" ? [event.id] : [],
  );
};

const historyText = async (threadId: string) => {
  const history = await threadHistory(threadId, null);

  return history.flatMap(({ event }) =>
    event.kind === "message" ? [`${event.role}: ${event.text}`] : [],
  );
};

describe("copilot threads", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let otherId = "";
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;

  const startedRow = async (message = "Which companies are in Berlin?") => {
    const { messageId, thread } = await startThread(runtime, fixture.workspace, {
      context: PAGE,
      message,
    });

    const row = await agentSessionRow(thread.id);
    assert.ok(
      row !== null &&
        row.eveSessionId !== undefined &&
        row.eveSessionId !== null &&
        row.eveSessionId !== "",
      "the thread started",
    );

    return { ...row, eveSessionId: row.eveSessionId, messageId, thread };
  };

  before(async () => {
    fixture = await createTestWorkspace("Tess");
    otherId = await addMember(fixture.workspaceId, "member", "Otto");
  });

  beforeEach(() => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond((message, turnId) => replyLines(`You said: ${message.text}`, turnId));
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(eq(users.id, otherId));
    await closeTestPools();
  });

  test("a start makes the thread's first eve session as its person, with the page; its turn is recorded", async () => {
    const row = await startedRow();
    assert.equal(row.thread.title, "Which companies are in Berlin?");
    assert.equal(row.budgetCents, THREAD_BUDGET_CENTS);
    assert.equal(row.eveSessionId, fake.sessionFor(row.id, 1));
    const session = fake.session(row.eveSessionId);
    assert.match(
      await sessionContext(eveAuthOf(session.caller)),
      /copilot conversation.*with Tess \(owner of the workspace/u,
    );
    assert.deepEqual(session.caller, {
      agentSessionId: row.id,
      eveSessionNumber: 1,
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });
    assert.deepEqual(session.sent, [{ pageContext: PAGE, text: "Which companies are in Berlin?" }]);
    assert.equal(row.status, "idle", "its turn settled");
    assert.deepEqual(await historyText(row.id), [
      "user: Which companies are in Berlin?",
      "agent: You said: Which companies are in Berlin?",
    ]);
    assert.deepEqual(
      await personMessageIds(row.id),
      [row.messageId],
      "the start names its message",
    );
  });

  test("a thread started with a profile keeps it and is told it each turn; one naming no profile doesn't start", async () => {
    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "How the desk works.",
        icon: "list-checks",
        id: "ws-thread-profiles",
        name: "Desk",
        profiles: [{ id: "closer", instructions: "Push for the close.", title: "Closer" }],
      },
    });

    const { thread } = await startThread(runtime, fixture.workspace, {
      message: "What should I close this week?",
      profile: "ws-thread-profiles/closer",
    });

    assert.equal(thread.profile, "ws-thread-profiles/closer");
    const row = await agentSessionRow(thread.id);
    const eveSessionId = row?.eveSessionId ?? null;
    assert.ok(eveSessionId !== null);
    const context = await sessionContext(eveAuthOf(fake.session(eveSessionId).caller));
    assert.match(context, /^# Profile: Closer \(Desk\)\n\n[^]*\n\nPush for the close\.$/mu);

    assert.equal(
      await codeOf(
        startThread(runtime, fixture.workspace, {
          message: "Hi",
          profile: "ws-thread-profiles/gone",
        }),
      ),
      "BAD_REQUEST",
    );

    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-thread-profiles" });
    assert.doesNotMatch(
      await sessionContext(eveAuthOf(fake.session(eveSessionId).caller)),
      /# Profile:/u,
      "a removed profile tells it nothing",
    );
  });
  test("a start eve refuses leaves no thread", async () => {
    const listed = await listThreads(fixture.workspace);
    fake.failNext("unavailable");
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, { message: "Hi" })),
      "SERVICE_UNAVAILABLE",
    );
    assert.deepEqual(await listThreads(fixture.workspace), listed);
  });

  test("a thread deleted as it starts gets nothing: its eve session is ended, and an end that fails is logged by id", async (t) => {
    const logged = t.mock.method(console, "error", () => null);
    let made = "";
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        createEveSession: async (caller, message) => {
          const created = await fake.createEveSession(caller, message);
          made = created.eveSessionId;
          await db
            .update(agentSessions)
            .set({ deletedAt: new Date() })
            .where(eq(agentSessions.id, caller.agentSessionId));

          return created;
        },
      },
    };
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, { message: "Hi" })),
      "CONFLICT",
    );
    assert.equal(fake.session(made).ended, true);

    runtime = {
      ...runtime,
      platform: {
        ...runtime.platform,
        end: async () => await Promise.reject(new Error("timed out")),
      },
    };
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, { message: "Hi" })),
      "CONFLICT",
    );
    const lines = logged.mock.calls.map(({ arguments: [line] }) => String(line));
    assert.ok(
      lines.some((line) => line.includes(`eve session ${made}`)),
      "the session left behind is logged by its id",
    );
  });

  test("a message goes to the thread's eve session with the page, and is named as its events name it", async () => {
    const row = await startedRow();

    const sent = await sendThreadMessage(runtime, fixture.workspace, {
      context: PAGE,
      message: "And in Paris?",
      threadId: row.id,
    });

    assert.deepEqual(await personMessageIds(row.id), [row.messageId, sent.messageId]);
    assert.notEqual(sent.messageId, row.messageId);
    assert.deepEqual(fake.session(row.eveSessionId).sent.at(-1), {
      pageContext: PAGE,
      text: "And in Paris?",
    });
    const history = await historyText(row.id);
    assert.deepEqual(history.slice(-2), ["user: And in Paris?", "agent: You said: And in Paris?"]);
  });

  test("once its eve session ended, a message starts the next, and the history runs on", async () => {
    const row = await startedRow("First");
    await fake.expire(row.eveSessionId);

    const second = await sendThreadMessage(runtime, fixture.workspace, {
      message: "Second",
      threadId: row.id,
    });

    assert.equal(second.thread.id, row.id);
    assert.deepEqual(await personMessageIds(row.id), [row.messageId, second.messageId]);
    assert.match(second.messageId, /^2:/u, "named in the session it went to");
    const rotated = await agentSessionRow(row.id);
    assert.equal(rotated?.eveSessionNumber, 2);
    assert.equal(rotated.eveSessionId, fake.sessionFor(row.id, 2));
    assert.equal(rotated.eveSessionCostCents, 0);
    const next = fake.session(rotated.eveSessionId ?? "");
    assert.equal(next.caller.eveSessionNumber, 2);
    assert.deepEqual(next.sent, [{ pageContext: undefined, text: "Second" }]);
    assert.deepEqual(await historyText(row.id), [
      "user: First",
      "agent: You said: First",
      "user: Second",
      "agent: You said: Second",
    ]);
  });

  test("a thread deleted as a message starts its next eve session leaves that session ended", async () => {
    const row = await startedRow("First");
    await fake.expire(row.eveSessionId);
    let made = "";
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        createEveSession: async (caller, message) => {
          const created = await fake.createEveSession(caller, message);
          made = created.eveSessionId;
          await db
            .update(agentSessions)
            .set({ deletedAt: new Date() })
            .where(eq(agentSessions.id, caller.agentSessionId));

          return created;
        },
      },
    };

    assert.equal(
      await codeOf(
        sendThreadMessage(runtime, fixture.workspace, { message: "Second", threadId: row.id }),
      ),
      "NOT_FOUND",
    );
    assert.equal(fake.session(made).ended, true);
  });

  test("a thread on a week-old eve session goes on in the next between turns, and the old one ends", async () => {
    const row = await startedRow("First");

    const weekOld = (status: "idle" | "running") =>
      db
        .update(agentSessions)
        .set({ eveSessionStartedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000), status })
        .where(eq(agentSessions.id, row.id));

    await weekOld("running");
    await sendThreadMessage(runtime, fixture.workspace, { message: "Second", threadId: row.id });
    const steered = await agentSessionRow(row.id);
    assert.equal(steered?.eveSessionNumber, 1, "a running turn takes the message");

    await weekOld("idle");

    const third = await sendThreadMessage(runtime, fixture.workspace, {
      message: "Third",
      threadId: row.id,
    });

    assert.match(third.messageId, /^2:/u);
    const rotated = await agentSessionRow(row.id);
    assert.equal(rotated?.eveSessionNumber, 2);
    assert.ok(Date.now() - (rotated?.eveSessionStartedAt.getTime() ?? 0) < 60_000);
    assert.equal(fake.session(row.eveSessionId).ended, false, "ended after the response");
    await afterResponse();
    assert.equal(fake.session(row.eveSessionId).ended, true);
    const history = await historyText(row.id);
    assert.deepEqual(history.slice(-2), ["user: Third", "agent: You said: Third"]);
  });

  test("two messages racing to an ended eve session both reach the one next session", async () => {
    const row = await startedRow("First");
    await fake.expire(row.eveSessionId);

    const racing = await Promise.all(
      ["Second", "Third"].map(
        async (message) =>
          await sendThreadMessage(runtime, fixture.workspace, { message, threadId: row.id }),
      ),
    );

    const rotated = await agentSessionRow(row.id);
    assert.equal(rotated?.eveSessionNumber, 2);
    assert.equal(fake.sessionFor(row.id, 3), undefined);
    const [, ...since] = await personMessageIds(row.id);
    assert.deepEqual(
      since.toSorted(),
      racing.map(({ messageId }) => messageId).toSorted(),
      "each is named as its own message",
    );
    const sent = fake.session(rotated.eveSessionId ?? "").sent.map(({ text }) => text);
    assert.deepEqual(sent.toSorted(), ["Second", "Third"]);
  });

  test("a turn the model's context window refused compacts the thread's eve session, which goes on", async () => {
    let refusal = "The request exceeds the model's context window.";
    fake.respond((_message, turnId) => [
      [
        {
          data: {
            error: { code: "MODEL_CALL_FAILED", message: refusal },
            outcome: "failed",
            turnId,
          },
          type: "turn.settled",
        },
      ],
    ]);
    const row = await startedRow("A long question");
    await afterResponse();

    const compactions = () =>
      fake.session(row.eveSessionId).events.filter(({ type }) => type === "context.settled").length;

    assert.equal(compactions(), 1);
    refusal = "The model is overloaded.";
    await sendThreadMessage(runtime, fixture.workspace, { message: "Again", threadId: row.id });
    await afterResponse();
    assert.equal(compactions(), 1, "only the window's refusal compacts");
    const rested = await agentSessionRow(row.id);
    assert.deepEqual([rested?.eveSessionNumber, rested?.eveSessionId], [1, row.eveSessionId]);
  });

  test("a session row ends with how it ended, and only then", async () => {
    const row = await startedRow();

    const stored = (values: Partial<typeof agentSessions.$inferInsert>) =>
      db.update(agentSessions).set(values).where(eq(agentSessions.id, row.id));

    const refused = violatesCheck(checkNameOf(agentSessions, "ended"));
    await assert.rejects(stored({ endedAt: new Date() }), refused, "working, yet ended");
    await assert.rejects(stored({ status: "ended" }), refused, "ended, with no end");
    await assert.rejects(
      stored({ endedAt: new Date(), status: "ended" }),
      refused,
      "ended, without how",
    );
  });

  test("a thread that spent its budget takes no more messages, and says so", async () => {
    const row = await startedRow();
    const fresh = await getThread(fixture.workspace, row.id);
    assert.equal(fresh.spent, false);

    const spentWith = async (values: Partial<typeof agentSessions.$inferInsert>) => {
      await db.update(agentSessions).set(values).where(eq(agentSessions.id, row.id));
      await assert.rejects(
        sendThreadMessage(runtime, fixture.workspace, { message: "More?", threadId: row.id }),
        hasCode("CONFLICT", THREAD_OUT_OF_BUDGET),
      );
      const spent = await getThread(fixture.workspace, row.id);
      assert.equal(spent.spent, true);
      const listed = await listThreads(fixture.workspace);
      assert.equal(listed.find((thread) => thread.id === row.id)?.spent, true);
    };

    await spentWith({ copyCostCents: { copy: 1 }, costCents: THREAD_BUDGET_CENTS - 1 });
    await spentWith({ copyCostCents: {}, costCents: THREAD_BUDGET_CENTS });
    assert.equal(fake.session(row.eveSessionId).sent.length, 1);
  });

  test("an interrupt stops the running turn; an ended eve session has none to stop", async () => {
    fake.respond(() => []);
    const row = await startedRow();
    await interruptThread(runtime, fixture.workspace, row.id);
    assert.equal(fake.session(row.eveSessionId).cancels, 1);
    const stopped = await agentSessionRow(row.id);
    assert.equal(stopped?.status, "idle");
    await fake.expire(row.eveSessionId);
    await interruptThread(runtime, fixture.workspace, row.id);
  });

  test("with its plugin off, a thread takes no message, as a start is refused; it still stops and goes", async () => {
    const row = await startedRow();
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "copilot" });

    try {
      const off = hasCode("PRECONDITION_FAILED", /The Copilot plugin \(copilot\) is turned off/u);
      await assert.rejects(startThread(runtime, fixture.workspace, { message: "Hi" }), off);
      await assert.rejects(
        sendThreadMessage(runtime, fixture.workspace, {
          message: "Still there?",
          threadId: row.id,
        }),
        off,
      );
      assert.equal(fake.session(row.eveSessionId).sent.length, 1, "nothing reached the agent");
      await interruptThread(runtime, fixture.workspace, row.id);
      await deleteThread(runtime, fixture.workspace, row.id);
      assert.equal(await codeOf(getThread(fixture.workspace, row.id)), "NOT_FOUND");
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot" });
    }
  });

  test("a delete takes the thread away at once; its eve session ends and its row and history go after the response", async () => {
    const row = await startedRow();
    const deleted = await deleteThread(runtime, fixture.workspace, row.id);
    assert.equal(deleted.id, row.id);
    const tombstoned = await agentSessionRow(row.id);
    assert.ok(tombstoned?.deletedAt, "tombstoned");
    const listed = await listThreads(fixture.workspace);
    assert.ok(!listed.some((thread) => thread.id === row.id));
    assert.equal(await codeOf(getThread(fixture.workspace, row.id)), "NOT_FOUND");
    assert.equal(await codeOf(deleteThread(runtime, fixture.workspace, row.id)), "NOT_FOUND");
    assert.equal(fake.session(row.eveSessionId).ended, false, "nothing ended yet");

    await afterResponse();
    assert.equal(fake.session(row.eveSessionId).ended, true);
    assert.equal(await agentSessionRow(row.id), null);
    assert.deepEqual(await threadHistory(row.id, null), []);
  });

  test("a thread is its person's own: another member neither sees nor touches it", async () => {
    const row = await startedRow();
    const other = sessionWorkspace({ id: otherId, name: "Otto" }, fixture.workspaceId, "member");
    const othersList = await listThreads(other);
    assert.ok(!othersList.some((thread) => thread.id === row.id));
    assert.equal(await codeOf(getThread(other, row.id)), "NOT_FOUND");
    assert.equal(
      await codeOf(sendThreadMessage(runtime, other, { message: "Hi", threadId: row.id })),
      "NOT_FOUND",
    );
    assert.equal(await codeOf(interruptThread(runtime, other, row.id)), "NOT_FOUND");
    assert.equal(await codeOf(deleteThread(runtime, other, row.id)), "NOT_FOUND");
    assert.equal(await codeOf(getThread(fixture.workspace, randomUUID())), "NOT_FOUND");
  });

  test("with AI off nothing starts, and the list says why", async () => {
    assert.equal(
      await codeOf(startThread(null, fixture.workspace, { message: "Hi" })),
      "PRECONDITION_FAILED",
    );

    const asOwner = routerClientFor({
      kind: "user",
      session: fakeSession({ userId: fixture.userId }),
    });

    const listed = await asOwner.threads.list({ workspace: fixture.slug });
    assert.equal(listed.unavailable, AGENT_UNAVAILABLE_MESSAGE);
  });

  test("threads are for people: a key is refused", async () => {
    const { token } = await insertTestKey(fixture, "admin");
    const found = await authenticateApiKey(token);
    assert.ok(found.ok);
    const asKey = routerClientFor({ key: found.key, kind: "api_key" });
    assert.equal(await codeOf(asKey.threads.list({ workspace: fixture.slug })), "FORBIDDEN");
  });
});
