import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { authenticateApiKey } from "../api-keys/api-key-auth";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  closeTestPools,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { AGENT_UNAVAILABLE_MESSAGE } from "./availability";
import { THREAD_BUDGET_CENTS } from "./budgets";
import { AgentPlatformError } from "./platform";
import type { AgentPlatform } from "./platform";
import { retireSession } from "./retire";
import { authenticateAgentToken } from "./session-principal";
import type { AgentRuntime } from "./runtime";
import { agentMcpServerUrl } from "./runtime";
import {
  confirmThreadTool,
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
} from "./sessions";

const recording = (fake: FakeAgentPlatform, calls: string[]): AgentPlatform => ({
  ...fake,
  createSession: (input) => {
    calls.push("createSession");
    return fake.createSession(input);
  },
  createVault: (input) => {
    calls.push("createVault");
    return fake.createVault(input);
  },
  putCredential: (vaultId, input) => {
    calls.push("putCredential");
    return fake.putCredential(vaultId, input);
  },
  sendEvents: (sessionId, events) => {
    calls.push(`sendEvents:${events.map((event) => event.kind).join(",")}`);
    return fake.sendEvents(sessionId, events);
  },
  updateCredential: (vaultId, credentialId, token) => {
    calls.push("updateCredential");
    return fake.updateCredential(vaultId, credentialId, token);
  },
});

const codeOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && "code" in error ? error.code : "other";
  }
  return "resolved";
};

const rowOf = (id: string) => db.query.agentSession.findFirst({ where: { id } });

const authenticates = async (token: string) => {
  const acting = await authenticateAgentToken(token);
  return acting.ok;
};

const PAGE = { currentPage: { object: "companies", page: "object" } };

describe("copilot threads", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let otherId = "";
  let fake: FakeAgentPlatform;
  let calls: string[] = [];
  let background: (() => Promise<void>)[] = [];
  let runtime: AgentRuntime;

  const afterResponse = async () => {
    const tasks = background;
    background = [];
    await Promise.all(tasks.map((task) => task()));
  };

  const startedRow = async (message = "Which companies are in Berlin?") => {
    const thread = await startThread(runtime, fixture.workspace, fixture.slug, {
      context: PAGE,
      message,
    });
    const row = await rowOf(thread.id);
    assert.ok(row?.anthropicSessionId && row.vaultId, "the thread started");
    return { ...row, anthropicSessionId: row.anthropicSessionId, thread, vaultId: row.vaultId };
  };

  before(async () => {
    fixture = await createTestWorkspace("Tess");
    otherId = await addMember(fixture.organizationId, "member", "Otto");
    // One platform for the suite: a session's id is unique among the rows, as the platform's are.
    fake = createFakeAgentPlatform();
  });

  beforeEach(() => {
    fake.respond(() => []);
    calls = [];
    background = [];
    runtime = {
      background: (task) => {
        background.push(task);
      },
      platform: recording(fake, calls),
    };
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(eq(user.id, otherId));
    await closeTestPools();
  });

  test("a start makes the vault and its credential, then the session in it, then says who and asks", async () => {
    const row = await startedRow();
    assert.deepEqual(calls, [
      "createVault",
      "putCredential",
      "createSession",
      "sendEvents:system,message",
    ]);
    assert.equal(row.status, "running");
    assert.equal(row.thread.title, "Which companies are in Berlin?");
    const session = await fake.getSession(row.anthropicSessionId);
    assert.ok(session);
    const created = fake.created(session.id);
    assert.deepEqual(created.vaultIds, [row.vaultId]);
    assert.equal(created.budgetCents, THREAD_BUDGET_CENTS);
    assert.equal(created.mcpServerUrl, agentMcpServerUrl());
    assert.equal(session.metadata.agent_session_id, row.id);
    assert.equal(session.metadata.kind, "thread");
    const [credential] = fake.credentials(row.vaultId);
    assert.ok(credential);
    assert.equal(credential.mcpServerUrl, agentMcpServerUrl());
    assert.equal(session.metadata.credential_id, credential.id);
    const acting = await authenticateAgentToken(credential.token);
    assert.ok(acting.ok);
    assert.deepEqual(
      [acting.principal.agentSessionId, acting.principal.userId],
      [row.id, fixture.userId],
    );
    const [system, message] = fake.sent(row.anthropicSessionId);
    assert.equal(system?.kind, "system");
    assert.match(system.kind === "system" ? system.text : "", /copilot conversation.*Tess/u);
    assert.equal(message?.kind, "message");
    assert.match(
      message.kind === "message" ? message.text : "",
      /^Which companies are in Berlin\?\n\n<page-context>\n.*"companies".*\n<\/page-context>$/u,
    );
  });

  test("a start that fails leaves no thread: what it made is deleted after the response", async () => {
    let vaultId = "";
    runtime = {
      ...runtime,
      platform: {
        ...runtime.platform,
        createSession: () => Promise.reject(new AgentPlatformError("unavailable", "timed out")),
        createVault: async (input) => {
          const vault = await fake.createVault(input);
          vaultId = vault.id;
          return vault;
        },
      },
    };
    const listed = await listThreads(fixture.workspace);
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, fixture.slug, { message: "Hi" })),
      "SERVICE_UNAVAILABLE",
    );
    assert.deepEqual(await listThreads(fixture.workspace), listed);
    assert.equal(fake.credentials(vaultId).length, 1);
    await afterResponse();
    assert.throws(() => fake.credentials(vaultId), { name: "AgentPlatformError" });
  });

  test("a thread deleted as it starts gets nothing: what was made is deleted, and a delete that fails is logged by id", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    let made = { sessionId: "", vaultId: "" };
    runtime = {
      ...runtime,
      platform: {
        ...runtime.platform,
        createSession: async (input) => {
          const session = await fake.createSession(input);
          made = { sessionId: session.id, vaultId: input.vaultIds[0] ?? "" };
          const rowId = input.metadata?.agent_session_id ?? "";
          await db
            .update(agentSession)
            .set({ deletedAt: new Date() })
            .where(eq(agentSession.id, rowId));
          return session;
        },
        deleteSession: () => Promise.reject(new AgentPlatformError("unavailable", "timed out")),
      },
    };
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, fixture.slug, { message: "Hi" })),
      "CONFLICT",
    );
    assert.throws(() => fake.credentials(made.vaultId), { name: "AgentPlatformError" });
    const lines = logged.mock.calls.map(({ arguments: [line] }) => String(line));
    assert.ok(
      lines.some((line) => line.includes(`session ${made.sessionId}`)),
      "the session left behind is logged by its id",
    );
  });

  test("a thread deleted once its session is told what to do is refused, and what was made goes", async () => {
    let made = { sessionId: "", vaultId: "" };
    runtime = {
      ...runtime,
      platform: {
        ...runtime.platform,
        sendEvents: async (sessionId, events) => {
          const sent = await fake.sendEvents(sessionId, events);
          const row = await db.query.agentSession.findFirst({
            where: { anthropicSessionId: sessionId },
          });
          assert.ok(row?.vaultId);
          made = { sessionId, vaultId: row.vaultId };
          await retireSession(runtime, row.id);
          return sent;
        },
      },
    };
    assert.equal(
      await codeOf(startThread(runtime, fixture.workspace, fixture.slug, { message: "Hi" })),
      "CONFLICT",
    );
    await afterResponse();
    assert.equal(await fake.getSession(made.sessionId), null);
    assert.throws(() => fake.credentials(made.vaultId), { name: "AgentPlatformError" });
  });

  test("a message rotates the session's token, then sends with the page; paused, it waits", async () => {
    const row = await startedRow();
    calls.length = 0;
    await sendThreadMessage(runtime, fixture.workspace, {
      context: PAGE,
      message: "And in Paris?",
      thread: row.id,
    });
    assert.deepEqual(calls, ["updateCredential", "sendEvents:message"]);
    const [credential] = fake.credentials(row.vaultId);
    assert.ok(credential && (await authenticates(credential.token)));

    fake.emit(row.anthropicSessionId, [
      {
        id: "sevt_ask",
        input: {},
        kind: "toolUse",
        name: "bash",
        permission: "ask",
        runner: { kind: "sandbox" },
        threadId: null,
      },
      { kind: "idle", stopReason: { eventIds: ["sevt_ask"], kind: "requiresAction" } },
    ]);
    assert.equal(
      await codeOf(
        sendThreadMessage(runtime, fixture.workspace, { message: "Hello?", thread: row.id }),
      ),
      "CONFLICT",
    );
    await confirmThreadTool(runtime, fixture.workspace, {
      result: "deny",
      thread: row.id,
      toolUse: "sevt_ask",
    });
    assert.deepEqual(fake.sent(row.anthropicSessionId).at(-1), {
      denyMessage: undefined,
      kind: "toolConfirmation",
      result: "deny",
      toolUseId: "sevt_ask",
    });
    await sendThreadMessage(runtime, fixture.workspace, { message: "Fine.", thread: row.id });
  });

  test("an interrupt stops the agent", async () => {
    const row = await startedRow();
    await interruptThread(runtime, fixture.workspace, row.id);
    assert.deepEqual(fake.sent(row.anthropicSessionId).at(-1), { kind: "interrupt" });
  });

  test("a delete takes the thread away at once; it is stopped, then its session, vault and row go after the response", async () => {
    const row = await startedRow();
    const [credential] = fake.credentials(row.vaultId);
    assert.ok(credential);
    fake.emit(row.anthropicSessionId, [{ kind: "status", status: "running" }]);
    fake.respond((_sessionId, event) =>
      event.kind === "interrupt" ? [{ kind: "idle", stopReason: { kind: "endTurn" } }] : [],
    );

    const deleted = await deleteThread(runtime, fixture.workspace, row.id);
    assert.equal(deleted.id, row.id);
    const tombstoned = await rowOf(row.id);
    assert.ok(tombstoned?.deletedAt, "tombstoned");
    const listed = await listThreads(fixture.workspace);
    assert.ok(!listed.some((thread) => thread.id === row.id));
    assert.equal(await codeOf(getThread(fixture.workspace, row.id)), "NOT_FOUND");
    assert.equal(await codeOf(deleteThread(runtime, fixture.workspace, row.id)), "NOT_FOUND");
    assert.equal(await authenticates(credential.token), false, "refused at once");
    assert.ok(await fake.getSession(row.anthropicSessionId), "nothing deleted yet");

    calls.length = 0;
    await afterResponse();
    assert.deepEqual(calls, ["sendEvents:interrupt"]);
    assert.equal(await fake.getSession(row.anthropicSessionId), null);
    assert.throws(() => fake.credentials(row.vaultId), { name: "AgentPlatformError" });
    assert.equal(await rowOf(row.id), undefined);
  });

  test("a thread is its person's own: another member neither sees nor touches it", async () => {
    const row = await startedRow();
    const other = createWorkspaceContext({
      actor: { id: otherId, name: "Otto", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: otherId,
    });
    const othersList = await listThreads(other);
    assert.ok(!othersList.some((thread) => thread.id === row.id));
    assert.equal(await codeOf(getThread(other, row.id)), "NOT_FOUND");
    assert.equal(
      await codeOf(sendThreadMessage(runtime, other, { message: "Hi", thread: row.id })),
      "NOT_FOUND",
    );
    assert.equal(await codeOf(deleteThread(runtime, other, row.id)), "NOT_FOUND");
    assert.equal(await codeOf(getThread(fixture.workspace, randomUUID())), "NOT_FOUND");
  });

  test("with AI off nothing starts, and the list says why", async () => {
    assert.equal(
      await codeOf(startThread(null, fixture.workspace, fixture.slug, { message: "Hi" })),
      "PRECONDITION_FAILED",
    );
    const asOwner = routerClientFor({
      kind: "session",
      session: fakeSession({ userId: fixture.userId }),
    });
    const listed = await asOwner.agent.list({ workspace: fixture.slug });
    assert.equal(listed.unavailable, AGENT_UNAVAILABLE_MESSAGE);
  });

  test("threads are for people: a key is refused", async () => {
    const { token } = await insertTestKey(fixture, "admin");
    const found = await authenticateApiKey(token);
    assert.ok(found.ok);
    const asKey = routerClientFor({ key: found.key, kind: "api_key" });
    assert.equal(await codeOf(asKey.agent.list({ workspace: fixture.slug })), "FORBIDDEN");
  });
});
