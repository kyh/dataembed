import "../testing/test-env.ts";
import "../automation/automation-runs.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import type { Job } from "@repo/contract/job/job-schema";
import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, agentSessions } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import type { Fact } from "eve/events";
import { z } from "zod";

import {
  FILL_BUDGET_MAX_CENTS,
  FIND_RECORDS_BUDGET_CENTS,
  jobBudgetCents,
} from "../agent/budgets.ts";
import { sessionContext } from "../agent/eve-agent.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { agentSessionPrincipal } from "../agent/session-principal.ts";
import { applyEveTransition } from "../agent/session-state.ts";
import { getObject } from "../object/objects.ts";
import { runPluginAction, setPluginEnabled } from "../plugin/plugins.ts";
import { createPluginRegistry } from "../plugin/registry.ts";
import { fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { eveAuthOf, replyLines } from "../testing/fake-agent-platform.ts";
import { routerClientFor } from "../testing/router-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  testKeyWorkspace,
} from "../testing/workspace.fixture.ts";
import { BUDGET_HOOK } from "../thread/thread-events.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { credentialWorkspace, sessionWorkspace } from "../workspace/workspace-context.ts";
import { cancelJob, getJob, jobStarter, listJobs, startJob } from "./jobs.ts";

const rowOf = async (id: string) => {
  const row = await db.query.agentSessions.findFirst({ where: { id } });
  assert.ok(row, `job ${id} has a row`);

  return row;
};

const eveSessionOf = async (id: string) => {
  const row = await rowOf(id);
  assert.ok(row.eveSessionId !== null && row.eveSessionId !== "", "the job runs on an eve session");

  return row.eveSessionId;
};

const settles = (outcome: "cancelled" | "completed" | "failed") =>
  [{ data: { outcome, turnId: "turn_job" }, type: "turn.settled" }] satisfies Fact[];

const stoppedAtBudget: Fact[] = [
  {
    data: { cause: { hook: BUDGET_HOOK }, outcome: "cancelled", turnId: "turn_job" },
    type: "turn.settled",
  },
];

const jobManifest = definePluginManifest({
  category: "data",
  description: "Starts jobs.",
  icon: "wrench",
  id: "job-kit",
  name: "Job kit",
  tier: "default",
});

const jobKit = definePluginServer(jobManifest, {
  actions: {
    fill: {
      description: "Starts a fill job on the object.",
      execute: async ({ ctx, input, target }) => ({
        job: await ctx.agent.startJob({
          kind: "fill",
          objectId: target.object.id,
          message: input.message,
          title: "Fill the industry",
          total: 12,
        }),
        kind: "job",
        message: "Started",
      }),
      icon: "sparkles",
      input: z.object({ message: z.string() }),
      target: "object",
      title: "Fill",
    },
  },
});

describe("budgets", () => {
  test("a fill's grows with its records between a floor and a cap; an import's is fixed", () => {
    assert.equal(jobBudgetCents("fill", null), 200);
    assert.equal(jobBudgetCents("fill", 100), 500);
    assert.equal(jobBudgetCents("fill", 100_000), FILL_BUDGET_MAX_CENTS);
    assert.equal(jobBudgetCents("find_records", 1000), FIND_RECORDS_BUDGET_CENTS);
  });
});

describe("jobs", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";
  let adminId = "";
  let companies = "";
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;

  const memberWorkspace = () =>
    sessionWorkspace({ id: memberId, name: "Mo" }, fixture.workspaceId, "member");

  const started = async (message = "Fill the industry of each company.") =>
    await startJob(runtime, fixture.workspace, {
      kind: "fill",
      objectId: "companies",
      message,
      title: "Fill industry",
      total: 40,
    });

  const read = async (job: { id: string }, waitSeconds = 0) =>
    await getJob(fixture.workspace, { jobId: job.id, waitSeconds });

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.workspaceId, "member", "Mo");
    adminId = await addMember(fixture.workspaceId, "admin", "Al");
    await connectSalesDemo(fixture.workspaceId);

    const object = await db.query.objects.findFirst({
      where: { slug: "companies", workspaceId: fixture.workspaceId },
    });

    assert.ok(object);
    companies = object.id;
  });

  beforeEach(() => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(inArray(users.id, [memberId, adminId]));
    await closeTestPools();
  });

  test("a start runs the job for its person, with the call's scope, and tells it what it is", async () => {
    const job = await started();
    assert.ok(job.status === "running", job.status);
    assert.ok(!("endedAt" in job));
    assert.deepEqual(
      {
        budgetCents: job.budgetCents,
        canCancel: job.canCancel,
        kind: job.kind,
        objectId: job.objectId,
        progress: job.progress,
        startedBy: job.startedBy,
        status: job.status,
      },
      {
        budgetCents: jobBudgetCents("fill", 40),
        canCancel: true,
        kind: "fill",
        objectId: companies,
        progress: { done: 0, total: 40 },
        startedBy: "Jo",
        status: "running",
      },
    );
    const row = await rowOf(job.id);
    assert.deepEqual([row.scope, row.userId], ["admin", fixture.userId]);
    const session = fake.session(await eveSessionOf(job.id));
    assert.match(
      await sessionContext(eveAuthOf(session.caller)),
      /a job, not a conversation: "Fill industry".*It runs for Jo \(owner of the workspace/su,
    );
    assert.deepEqual(session.caller, {
      agentSessionId: job.id,
      eveSessionNumber: 1,
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });
    assert.deepEqual(session.sent, [
      { pageContext: undefined, text: "Fill the industry of each company." },
    ]);
  });

  test("a job keeps the scope of the call that started it", async () => {
    const job = await startJob(runtime, testKeyWorkspace(fixture, "write"), {
      kind: "find_records",
      message: "Find companies",
      title: "Find companies",
    });

    const row = await rowOf(job.id);
    assert.deepEqual([row.scope, row.userId], ["write", fixture.userId]);
    assert.equal(job.budgetCents, FIND_RECORDS_BUDGET_CENTS);
  });

  test("a running job offers cancel only to a call jobs_cancel would take: never a read key", async () => {
    const job = await started();

    const offered = async (workspace: WorkspaceContext) => {
      const seen = await getJob(workspace, { jobId: job.id, waitSeconds: 0 });

      return seen.status === "running" ? seen.canCancel : assert.fail(seen.status);
    };

    assert.equal(await offered(testKeyWorkspace(fixture, "read")), false);
    assert.equal(await offered(testKeyWorkspace(fixture, "write")), true);
    assert.equal(await offered(memberWorkspace()), false);
  });

  test("another person's job is cancelled only with an admin's role and the admin scope", async () => {
    const job = await started();
    const admin = { userId: adminId, workspaceId: fixture.workspaceId };
    const adminWriteKey = testKeyWorkspace(admin, "write", "admin");
    const seen = await getJob(adminWriteKey, { jobId: job.id, waitSeconds: 0 });
    assert.ok(seen.status === "running" && !seen.canCancel, seen.status);
    await assert.rejects(cancelJob(runtime, adminWriteKey, job.id), hasCode("FORBIDDEN"));

    const cancelled = await cancelJob(runtime, testKeyWorkspace(admin, "admin", "admin"), job.id);
    assert.equal(cancelled.status, "cancelled");
  });

  test("a job can't start from another job, or with AI off", async () => {
    const inJob = credentialWorkspace({
      agentSessionId: randomUUID(),
      kind: "agent_session",
      role: "owner",
      scope: "admin",
      sessionKind: "fill",
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });

    const request = { kind: "fill", message: "Fill", title: "Fill" } as const;
    await assert.rejects(startJob(runtime, inJob, request), hasCode("FORBIDDEN"));
    await assert.rejects(
      startJob(null, fixture.workspace, request),
      hasCode("PRECONDITION_FAILED"),
    );
  });

  test("a job whose plugin is off is refused before anything is made", async () => {
    const rows = () =>
      db
        .select({ id: agentSessions.id })
        .from(agentSessions)
        .where(eq(agentSessions.workspaceId, fixture.workspaceId));

    const existing = await rows();
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "ai-fill" });

    try {
      await assert.rejects(
        started(),
        hasCode("PRECONDITION_FAILED", /The AI fields plugin \(ai-fill\) is turned off/u),
      );
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "ai-fill" });
    }

    assert.deepEqual(await rows(), existing);
  });

  test("a start eve refuses leaves no job", async (t) => {
    t.mock.method(console, "error", () => null);
    const listed = await listJobs(fixture.workspace, {});
    fake.failNext("unavailable");
    await assert.rejects(started(), hasCode("SERVICE_UNAVAILABLE"));
    assert.deepEqual(await listJobs(fixture.workspace, {}), listed);
  });

  test("a plugin action answers with the job it started", async () => {
    const registry = createPluginRegistry([jobManifest], { "job-kit": jobKit });

    const result = await runPluginAction(
      fixture.workspace,
      {
        actionId: "fill",
        input: { message: "Do it" },
        pluginId: "job-kit",
        target: { object: "companies" },
      },
      jobStarter(runtime, fixture.workspace),
      { registry },
    );

    assert.ok(result.kind === "job");
    assert.equal(result.message, "Started");
    assert.deepEqual(
      [result.job.title, result.job.objectId, result.job.progress],
      ["Fill the industry", companies, { done: 0, total: 12 }],
    );
  });

  test("its progress counts the records its session created or changed; the list is by object", async () => {
    const job = await started();

    const entry = (recordId: string, kind: "note_added" | "record_updated") =>
      ({
        actor: { id: fixture.userId, name: "AI fill", kind: "agent_session" },
        agentSessionId: job.id,
        kind,
        objectId: companies,
        payload:
          kind === "note_added"
            ? { message: "Source: example.com" }
            : { changes: [{ after: "Fintech", fieldId: "industry", before: null }] },
        recordId,
        workspaceId: fixture.workspaceId,
      }) satisfies typeof activity.$inferInsert;

    await db
      .insert(activity)
      .values([
        entry("1", "record_updated"),
        entry("2", "record_updated"),
        entry("2", "record_updated"),
        entry("3", "record_updated"),
        entry("3", "note_added"),
        entry("4", "note_added"),
      ]);
    const seen = await read(job);
    assert.deepEqual(seen.progress, { done: 3, total: 40 });
    const listed = await listJobs(fixture.workspace, { object: "companies" });
    assert.ok(listed.some((listedJob) => listedJob.id === job.id && listedJob.progress.done === 3));
    const people = await listJobs(fixture.workspace, { object: "people" });
    assert.ok(!people.some((listedJob) => listedJob.id === job.id));
  });

  test("what its session writes through the router counts as its progress", async () => {
    const job = await started();

    const asJob = routerClientFor({
      agentSessionId: job.id,
      kind: "agent_session",
      role: "owner",
      scope: "admin",
      sessionKind: "fill",
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });

    const { fields } = await getObject(fixture.workspace, "companies");
    const nameId = fields.find((field) => field.slug === "name")?.id ?? "";

    const { records } = await asJob.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Filled Co" } }, { values: { [nameId]: "Found Co" } }],
      workspace: fixture.slug,
    });

    const [filled] = records;
    assert.ok(filled);
    await asJob.records.update({
      object: "companies",
      records: [{ recordId: filled.id, values: { [nameId]: "Filled Co, Inc." } }],
      workspace: fixture.slug,
    });
    const seen = await read(job);
    assert.deepEqual(seen.progress, { done: 2, total: 40 });
  });

  test("at the end of its turn it is done, and its eve session is ended after the response", async () => {
    const job = await started();
    const eveSessionId = await eveSessionOf(job.id);
    await fake.record(eveSessionId, settles("completed"));
    const done = await read(job);
    assert.deepEqual([done.status, "canCancel" in done], ["done", false]);
    assert.equal(fake.session(eveSessionId).ended, false);
    assert.deepEqual(fake.jobsEnded(), []);

    await afterResponse();
    assert.equal(fake.session(eveSessionId).ended, true);
    assert.deepEqual(fake.jobsEnded(), [job.id]);
    const released = await rowOf(job.id);
    assert.deepEqual(
      [released.status, released.endReason, released.eveSessionId],
      ["ended", "endTurn", null],
    );
  });

  test("a turn that settles before its start returns ends the job, and still releases its eve session", async () => {
    fake.respond((message, turnId) => replyLines(`Done: ${message.text}`, turnId));
    const job = await started();
    assert.ok(job.status === "done", job.status);
    const eveSessionId = fake.sessionFor(job.id, 1) ?? "";
    await afterResponse();
    assert.equal(fake.session(eveSessionId).ended, true);
    const released = await rowOf(job.id);
    assert.equal(released.eveSessionId, null);
  });

  test("its budget's stop is out of budget; a failed turn or a vanished eve session is a failure", async () => {
    const spent = await started();
    await fake.record(await eveSessionOf(spent.id), stoppedAtBudget);
    const failing = await started();
    await fake.record(await eveSessionOf(failing.id), settles("failed"));
    const gone = await started();
    await fake.expire(await eveSessionOf(gone.id));

    const [outOfBudget, failed, vanished] = await Promise.all(
      [spent, failing, gone].map(async (job) => await read(job)),
    );

    assert.deepEqual(
      [outOfBudget?.status, failed?.status, vanished?.status],
      ["outOfBudget", "failed", "failed"],
    );
    const goneRow = await rowOf(gone.id);
    assert.equal(goneRow.endReason, "gone");
  });

  test("a wait answers as soon as the job ends", async () => {
    const job = await started();
    const eveSessionId = await eveSessionOf(job.id);
    setTimeout(() => {
      void fake.record(eveSessionId, settles("completed"));
    }, 50);
    const startedAt = Date.now();
    const ended = await read(job, 10);
    assert.equal(ended.status, "done");
    assert.ok(Date.now() - startedAt < 5000);
  });

  test("a cancel is for whoever started it or an admin; it ends the job at once and refuses its tools", async () => {
    const job = await started();
    const eveSessionId = await eveSessionOf(job.id);
    await assert.rejects(cancelJob(runtime, memberWorkspace(), job.id), hasCode("FORBIDDEN"));

    const cancelled = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(cancelled.status, "cancelled");
    assert.ok(!("canCancel" in cancelled));
    const acting = await agentSessionPrincipal(job.id, fixture.workspaceId, fixture.userId);
    assert.ok(!acting.ok, "its tools are refused at once");
    const again = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(again.status, "cancelled");

    await afterResponse();
    assert.equal(fake.session(eveSessionId).ended, true);
    const row = await rowOf(job.id);
    assert.deepEqual([row.status, row.endReason, row.eveSessionId], ["ended", "cancelled", null]);
  });

  test("a cancel as it starts ends it once it has started, and releases it", async () => {
    const midStart: Job[] = [];
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        createEveSession: async (caller, message) => {
          midStart.push(await cancelJob(runtime, fixture.workspace, caller.agentSessionId));

          return await fake.createEveSession(caller, message);
        },
      },
    };
    const job = await started();
    assert.deepEqual(
      midStart.map((cancelled) => cancelled.status),
      ["stopping"],
    );
    assert.ok(job.status === "cancelled", job.status);
    assert.ok(job.endedAt);
    const eveSessionId = fake.sessionFor(job.id, 1) ?? "";

    await afterResponse();
    const row = await rowOf(job.id);
    assert.deepEqual([row.status, row.endReason, row.eveSessionId], ["ended", "cancelled", null]);
    assert.equal(fake.session(eveSessionId).ended, true);
    const listed = await listJobs(fixture.workspace, {});
    assert.equal(listed.find((listedJob) => listedJob.id === job.id)?.status, "cancelled");
  });

  test("a late or stale hook can't bring a finished job back", async () => {
    const job = await started();
    const eveSessionId = await eveSessionOf(job.id);
    const stale = await rowOf(job.id);
    await cancelJob(runtime, fixture.workspace, job.id);
    await applyEveTransition(runtime, stale, eveSessionId, { kind: "turnStarted" });
    await applyEveTransition(runtime, stale, eveSessionId, {
      endReason: "endTurn",
      kind: "turnSettled",
    });
    const row = await rowOf(job.id);
    assert.deepEqual([row.status, row.endReason], ["ended", "cancelled"]);
  });

  test("a job cancelled after its hook read the row still ends cancelled", async () => {
    const job = await started();
    const eveSessionId = await eveSessionOf(job.id);
    const stale = await rowOf(job.id);
    await db
      .update(agentSessions)
      .set({ cancelRequestedAt: new Date() })
      .where(eq(agentSessions.id, job.id));
    await applyEveTransition(runtime, stale, eveSessionId, {
      endReason: "endTurn",
      kind: "turnSettled",
    });
    const row = await rowOf(job.id);
    assert.deepEqual([row.status, row.endReason], ["ended", "cancelled"]);
  });

  test("another workspace's job is not found", async () => {
    const job = await started();
    const other = await createTestWorkspace("Ollie");

    try {
      await assert.rejects(
        getJob(other.workspace, { jobId: job.id, waitSeconds: 0 }),
        hasCode("NOT_FOUND"),
      );
      await assert.rejects(cancelJob(runtime, other.workspace, job.id), hasCode("NOT_FOUND"));
    } finally {
      await other.remove();
    }
  });
});
