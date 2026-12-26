import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { toolNameOf } from "@repo/contract/agent-catalog";
import type { ThreadEvent } from "@repo/contract/thread/thread-event-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, approvals } from "@repo/db/drizzle-schema";
import { rateLimits, users } from "@repo/db/drizzle-schema-auth";
import type { Fact } from "eve/events";

import { findAgentTool } from "../agent-tools/registry.ts";
import { agentInstructions, toolGuide } from "../mcp/instructions.ts";
import {
  createWorkspacePlugin,
  resetWorkspacePlugin,
  updateWorkspacePlugin,
} from "../plugin/workspace-plugins.ts";
import { RATE_LIMITS, rateLimitKey } from "../rate-limit.ts";
import { agentSessionRow, createAgentSession } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { eveAuthOf } from "../testing/fake-agent-platform.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  setMemberRole,
} from "../testing/workspace.fixture.ts";
import { archiveThreadEvents, threadHistory } from "../thread/thread-archive.ts";
import { BUDGET_HOOK } from "../thread/thread-events.ts";
import { credentialWorkspace } from "../workspace/workspace-context.ts";
import {
  agentCallModelOutput,
  agentToolsOffered,
  budgetSpent,
  copyBudgetSpent,
  runAgentTool,
  runScreenShow,
  saveEveFact,
  sessionContext,
  sessionHasScreen,
  sessionOpening,
  sessionWorkspaceSkills,
} from "./eve-agent.ts";
import { agentSessionPrincipal } from "./session-principal.ts";

const RENAME = toolNameOf(["workspaces", "setName"]);

const toolNamesFor = async (auth: Parameters<typeof agentToolsOffered>[0]) => {
  const offered = await agentToolsOffered(auth);

  return offered.map(({ name }) => name);
};

const toolNamed = (name: string) => {
  const tool = findAgentTool(name);
  assert.ok(tool, name);

  return tool;
};

const completed: Fact = { data: { outcome: "completed", turnId: "turn_1" }, type: "turn.settled" };

const stoppedAtBudget: Fact = {
  data: { cause: { hook: BUDGET_HOOK }, outcome: "cancelled", turnId: "turn_1" },
  type: "turn.settled",
};

const idOf = (event: ThreadEvent) => ("id" in event ? event.id : null);

const agentSaid = (session: number, line: number, index: number) => ({
  at: { index, line, session },
  event: {
    id: `${session}:part_${line}_${index}`,
    kind: "message" as const,
    role: "agent" as const,
    text: "Hi",
  },
});

const retire = (id: string) =>
  db.update(agentSessions).set({ deletedAt: new Date() }).where(eq(agentSessions.id, id));

const notesManifest = (instructions: string) => ({
  description: "What agents should know here.",
  icon: "message-square-text",
  id: "ws-session-notes",
  instructions,
  name: "Notes",
});

describe("what the eve agent asks of the app", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId: string;

  const authOf = (agentSessionId: string, userId = fixture.userId, eveSessionNumber = 1) =>
    eveAuthOf({
      agentSessionId,
      eveSessionNumber,
      userId,
      workspaceId: fixture.workspaceId,
    });

  const recorded = async (agentSessionId: string, event: Fact, line = 3, eveSessionNumber = 1) => {
    await saveEveFact(
      {
        auth: authOf(agentSessionId, fixture.userId, eveSessionNumber),
        eveSessionId: `sess_${agentSessionId}`,
        event,
        position: { index: 0, line },
      },
      null,
    );
  };

  before(async () => {
    fixture = await createTestWorkspace("Eve");
    memberId = await addMember(fixture.workspaceId, "member", "Moe");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(eq(users.id, memberId));
    await closeTestPools();
  });

  test("a session opens with its title, and a thread that goes on with its messages so far", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    assert.deepEqual(await sessionOpening(authOf(thread)), { title: "Test session" });
    await archiveThreadEvents({ id: thread, workspaceId: fixture.workspaceId }, [
      {
        at: { index: 1, line: 1, session: 1 },
        event: { id: "1:dlv_1", kind: "message", role: "user", text: "Which are in Berlin?" },
      },
      {
        at: { index: 0, line: 2, session: 1 },
        event: { id: "1:call_1", input: {}, kind: "toolUse", name: "bash", runner: "sandbox" },
      },
      {
        at: { index: 0, line: 3, session: 1 },
        event: { id: "1:part_0", kind: "message", role: "agent", text: "  " },
      },
      {
        at: { index: 0, line: 4, session: 1 },
        event: { id: "1:part_1", kind: "message", role: "agent", text: "Three are." },
      },
    ]);
    assert.deepEqual(await sessionOpening(authOf(thread, fixture.userId, 2)), {
      history: [
        { id: "1:dlv_1", role: "user", text: "Which are in Berlin?" },
        { id: "1:part_1", role: "assistant", text: "Three are." },
      ],
      title: "Test session",
    });
    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    assert.deepEqual(await sessionOpening(authOf(job)), { title: "Test session" });
    await retire(thread);
    assert.deepEqual(await sessionOpening(authOf(thread)), {});
    assert.equal(await sessionContext(authOf(thread)), "");
  });

  test("a session's context says what it is, whom it acts for and the day, as they are that turn", async () => {
    const thread = await createAgentSession(fixture.workspaceId, memberId);
    const auth = authOf(thread, memberId);
    const started = await sessionContext(auth, new Date("2026-03-01T23:59:00Z"));
    assert.ok(
      started.includes(
        `a copilot conversation beside dataembed's pages, with Moe (member of the workspace "${fixture.slug}")`,
      ),
      started,
    );
    assert.match(started, /Today is 2026-03-01 \(UTC\)/u);
    assert.ok(started.includes(`Its agent session id is ${thread}`), started);
    await setMemberRole(fixture.workspaceId, memberId, "admin");
    const nextWeek = await sessionContext(auth, new Date("2026-03-08T00:00:00Z"));
    assert.match(nextWeek, /with Moe \(admin of the workspace/u);
    assert.match(nextWeek, /Today is 2026-03-08 \(UTC\)/u);
    assert.doesNotMatch(nextWeek, /2026-03-01|member of/u);
    await setMemberRole(fixture.workspaceId, memberId, "member");

    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    const jobs = await sessionContext(authOf(job));
    assert.match(jobs, /a job, not a conversation: "Test session"/u);
    assert.ok(jobs.includes(`It runs for Eve (owner of the workspace "${fixture.slug}")`), jobs);
    assert.ok(jobs.includes(`Its agent session id is ${job}`), jobs);
    assert.match(jobs, new RegExp(`Today is ${new Date().toISOString().slice(0, 4)}`, "u"));
  });

  test("a session's context carries the tool guide an MCP client gets for the same person", async () => {
    const members = await createAgentSession(fixture.workspaceId, memberId);
    const context = await sessionContext(authOf(members, memberId));
    const acting = await agentSessionPrincipal(members, fixture.workspaceId, memberId);
    assert.ok(acting.ok && acting.principal.kind === "agent_session");
    const workspace = credentialWorkspace(acting.principal);
    assert.ok(context.endsWith(await agentInstructions(workspace)), "all an MCP client is told");
    const guide = toolGuide(workspace);
    assert.match(
      guide,
      /^This agent session acts with the Write scope \(write\), so you can't call the tools that need more:$/mu,
    );
    assert.match(guide, /^- Admin \(admin\): .* Only owners and admins hold it\.$/mu);

    const owners = await createAgentSession(fixture.workspaceId, fixture.userId);
    const ownersContext = await sessionContext(authOf(owners));
    assert.match(ownersContext, /Start with workspaces_describe/u);
    assert.doesNotMatch(ownersContext, /can't call the tools/u, "an owner's session lacks nothing");
  });

  test("a session that can't act now is told so, and why, in place of whom it acts for", async () => {
    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "find_records");
    await db
      .update(agentSessions)
      .set({ cancelRequestedAt: new Date() })
      .where(eq(agentSessions.id, job));
    assert.equal(
      await sessionContext(authOf(job)),
      "This session can't act in dataembed now: This agent session was stopped.",
    );
  });

  test("a session reads the workspace's notes as they are now, so an edit reaches it", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);

    await createWorkspacePlugin(fixture.workspace, {
      manifest: notesManifest("Deals are in EUR."),
    });
    assert.match(await sessionContext(authOf(thread)), /# Workspace notes.*Deals are in EUR\./su);
    await updateWorkspacePlugin(fixture.workspace, {
      manifest: notesManifest("Deals are in USD."),
    });
    const edited = await sessionContext(authOf(thread));
    assert.match(edited, /## Notes\n\nDeals are in USD\./u);
    assert.doesNotMatch(edited, /EUR/u);
    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-session-notes" });
    assert.doesNotMatch(await sessionContext(authOf(thread)), /Workspace notes/u);
  });

  test("its workspace skills are its person's now, named in its guide, and none once it can't act", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    const step = { body: "# Standup\n\n1. List yesterday's changes.", description: "Run standup." };

    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "How this team works.",
        icon: "list-checks",
        id: "ws-session-skills",
        name: "Team",
        skills: [{ ...step, id: "standup" }],
      },
    });
    assert.deepEqual(await sessionWorkspaceSkills(authOf(thread)), [{ ...step, name: "standup" }]);
    assert.match(await sessionContext(authOf(thread)), /Skills, [^\n]*, standup\. Before a task/u);

    const members = await createAgentSession(fixture.workspaceId, memberId);
    assert.deepEqual(
      await sessionWorkspaceSkills(authOf(members, memberId)),
      [],
      "only its maker's",
    );

    await retire(thread);
    assert.deepEqual(await sessionWorkspaceSkills(authOf(thread)), []);
    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-session-skills" });
  });

  test("only a thread shows things on a screen: screen_show checks what it names and writes nothing", async () => {
    await connectSalesDemo(fixture.workspaceId);
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    assert.equal(await sessionHasScreen(authOf(thread)), true);
    assert.equal(await sessionHasScreen(authOf(job)), false);

    assert.deepEqual(await runScreenShow(authOf(thread), { object: "deals" }), {
      kind: "ran",
      text: "Their tab opens deals.",
    });

    const filtered = await runScreenShow(authOf(thread), {
      filter: { conditions: [{ field: "stage", operator: "isNotEmpty" }], join: "and" },
      object: "deals",
    });

    assert.equal(filtered.kind, "ran");

    const twice = await runScreenShow(authOf(thread), {
      filter: {
        conditions: [
          { field: "stage", operator: "eq", value: "won" },
          { field: "stage", operator: "eq", value: "lost" },
        ],
        join: "or",
      },
      object: "deals",
    });

    assert.equal(twice.kind, "ran", "a filter may name a field twice");
    const missing = await runScreenShow(authOf(thread), { object: "nothing_here" });
    assert.equal(missing.kind, "failed");

    const unknownField = await runScreenShow(authOf(thread), {
      filter: { conditions: [{ field: "mood", operator: "isEmpty" }] },
      object: "deals",
    });

    assert.equal(unknownField.kind, "failed");
    assert.match(unknownField.text, /mood/u);

    assert.deepEqual(await runScreenShow(authOf(job), { object: "deals" }), {
      kind: "failed",
      text: "Only a copilot thread has a screen to show something on.",
    });
  });

  test("its tools are its person's now, and none once it can't act", async () => {
    const owners = await createAgentSession(fixture.workspaceId, fixture.userId, "find_records");
    const members = await createAgentSession(fixture.workspaceId, memberId);
    const ownerTools = await toolNamesFor(authOf(owners));
    const memberTools = await toolNamesFor(authOf(members, memberId));
    assert.ok(ownerTools.includes(RENAME));
    assert.ok(!memberTools.includes(RENAME), "a member's session gets no admin tool");
    assert.ok(memberTools.length > 0 && memberTools.every((name) => ownerTools.includes(name)));
    await db
      .update(agentSessions)
      .set({ cancelRequestedAt: new Date() })
      .where(eq(agentSessions.id, owners));
    assert.deepEqual(await toolNamesFor(authOf(owners)), []);
  });

  test("a tool runs as the session's person, who is read afresh at every call", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    const get = toolNamed(toolNameOf(["workspaces", "get"]));
    const read = await runAgentTool(authOf(thread), get, {});
    assert.equal(read.kind, "ran");
    assert.match(read.text, /Eve's workspace/u);
    assert.deepEqual(agentCallModelOutput(read), { type: "text", value: read.text });

    const renamed = await runAgentTool(authOf(thread), toolNamed(RENAME), {
      name: "Renamed by the agent",
    });

    assert.ok(renamed.kind === "held", "an irreversible call is held");
    const held = await db.query.approvals.findFirst({ where: { agentSessionId: thread } });
    assert.deepEqual([held?.procedure, held?.id], ["workspaces.setName", renamed.approval.id]);
    assert.match(renamed.text, /approv/iu, "and the model reads why");
    assert.deepEqual(agentCallModelOutput(renamed), { type: "error-text", value: renamed.text });

    const limited = { count: RATE_LIMITS.agentSession.max, lastRequest: Date.now() };
    await db
      .insert(rateLimits)
      .values({
        ...limited,
        id: randomUUID(),
        key: rateLimitKey(RATE_LIMITS.agentSession, { agentSession: thread }),
      })
      .onConflictDoUpdate({ set: limited, target: rateLimits.key });
    const refused = await runAgentTool(authOf(thread), get, {});
    assert.deepEqual(refused, { kind: "failed", text: RATE_LIMITS.agentSession.message });
    assert.deepEqual(agentCallModelOutput(refused), { type: "error-text", value: refused.text });
    await retire(thread);
    assert.deepEqual(await runAgentTool(authOf(thread), get, {}), {
      kind: "failed",
      text: "This agent session has ended.",
    });
    await db.delete(approvals).where(eq(approvals.agentSessionId, thread));
  });

  test("each eve session's cost counts once, against the session's whole budget", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    assert.equal(await budgetSpent(authOf(thread), 0.4), false);
    assert.equal(await budgetSpent(authOf(thread), 0.3), false, "a lower report counts nothing");
    await db
      .update(agentSessions)
      .set({ eveSessionCostCents: 0, eveSessionNumber: 2 })
      .where(eq(agentSessions.id, thread));
    assert.equal(await budgetSpent(authOf(thread, fixture.userId, 1), 5), false, "a stale session");
    assert.equal(await budgetSpent(authOf(thread, fixture.userId, 2), 0.6), true);
    const row = await agentSessionRow(thread);
    assert.equal(row?.costCents, 100);
  });

  test("the copies fan_out runs count against the session's budget together, once each", async () => {
    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    const auth = authOf(job);
    assert.equal(await budgetSpent(auth, 0.1), false);
    assert.equal(await copyBudgetSpent(auth, "copy_a", 0.4), false);
    assert.equal(
      await copyBudgetSpent(auth, "copy_a", 0.3),
      false,
      "a lower report counts nothing",
    );
    assert.equal(await copyBudgetSpent(auth, "copy_b", 0.4), false);
    assert.equal(await copyBudgetSpent(auth, "copy_b", 0.5), true, "neither alone, both together");
    assert.equal(
      await copyBudgetSpent(authOf(job, fixture.userId, 2), "copy_c", 5),
      false,
      "stale",
    );
    assert.equal(await budgetSpent(auth, 0.95), false, "the session's own cost now holds theirs");
    const row = await agentSessionRow(job);
    assert.equal(row?.costCents, 95);
  });

  test("a thread's facts join its history and move it; a job's settle ends it; a retired one's are dropped", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    await recorded(thread, {
      data: { cause: { deliveryId: "dlv_1" }, follows: null, turnId: "turn_1" },
      type: "turn.started",
    });
    const running = await agentSessionRow(thread);
    assert.deepEqual([running?.status, running?.eveSessionId], ["running", `sess_${thread}`]);
    await recorded(
      thread,
      {
        data: { kind: "text", partId: "part_1", phase: "reply", value: "Three are." },
        type: "content.completed",
      },
      4,
      2,
    );
    await recorded(thread, completed, 5);
    const idle = await agentSessionRow(thread);
    assert.equal(idle?.status, "idle");
    const history = await threadHistory(thread, null);
    assert.deepEqual(
      history.map(({ at, event }) => [at, idOf(event)]),
      [
        [{ index: 0, line: 3, session: 1 }, "1.3.0"],
        [{ index: 0, line: 5, session: 1 }, "1.5.0"],
        [{ index: 0, line: 4, session: 2 }, "2:part_1"],
      ],
    );

    const job = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    await recorded(job, stoppedAtBudget);
    const ended = await agentSessionRow(job);
    assert.deepEqual(
      [ended?.status, ended?.endReason, ended?.eveSessionId],
      ["ended", "budgetReached", `sess_${job}`],
    );
    assert.deepEqual(await threadHistory(job, null), [], "a job keeps no history");

    const retired = await createAgentSession(fixture.workspaceId, fixture.userId);
    await retire(retired);
    await recorded(retired, completed);
    assert.deepEqual(await threadHistory(retired, null), []);
  });

  test("a thread whose eve session failed rests, unless it had moved on to the next", async () => {
    const failed: Fact = {
      data: { error: { code: "MODEL_SELECTION_FAILED", message: "No window" }, outcome: "failed" },
      type: "session.ended",
    };

    const started: Fact = {
      data: { cause: { deliveryId: "dlv_1" }, follows: null, turnId: "turn_1" },
      type: "turn.started",
    };

    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    await recorded(thread, started);
    await recorded(thread, failed, 4);
    const rested = await agentSessionRow(thread);
    assert.equal(rested?.status, "idle");
    const history = await threadHistory(thread, null);
    assert.deepEqual(history.at(-1)?.event, {
      id: "1.4.0",
      kind: "status",
      status: "idle",
      stopReason: "other",
    });

    const movedOn = await createAgentSession(fixture.workspaceId, fixture.userId);
    await recorded(movedOn, started);
    await db
      .update(agentSessions)
      .set({ eveSessionId: "sess_next" })
      .where(eq(agentSessions.id, movedOn));
    await recorded(movedOn, failed, 4);
    const running = await agentSessionRow(movedOn);
    assert.equal(running?.status, "running");
  });

  test("a thread's history reads in order, after a cursor", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    await archiveThreadEvents({ id: thread, workspaceId: fixture.workspaceId }, [
      agentSaid(2, 1, 0),
      agentSaid(1, 9, 0),
      agentSaid(1, 2, 1),
      agentSaid(1, 2, 0),
    ]);

    const ids = async (cursor: Parameters<typeof threadHistory>[1]) => {
      const history = await threadHistory(thread, cursor);

      return history.map(({ event }) => idOf(event));
    };

    assert.deepEqual(await ids(null), ["1:part_2_0", "1:part_2_1", "1:part_9_0", "2:part_1_0"]);
    assert.deepEqual(await ids({ index: 0, line: 2, session: 1 }), [
      "1:part_2_1",
      "1:part_9_0",
      "2:part_1_0",
    ]);
    assert.deepEqual(await ids({ index: 0, line: 9, session: 1 }), ["2:part_1_0"]);
  });
});
