import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import type { Job } from "@repo/contract/job/job-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, agentSession } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { getObject } from "../crm/objects";
import { createPluginRegistry } from "../plugins/registry";
import { runPluginAction, setPluginEnabled } from "../plugins/runtime";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  addMember,
  apiKeyWorkspace,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { FILL_BUDGET_MAX_CENTS, IMPORT_BUDGET_CENTS, jobBudgetCents } from "./budgets";
import { cancelJob, getJob, jobStarter, listJobs, startJob } from "./jobs";
import { AgentPlatformError } from "./platform";
import type { AgentRuntime } from "./runtime";
import { authenticateAgentToken } from "./session-principal";
import { syncAgentSession, UNATTENDED_DENIAL } from "./session-state";

const rowOf = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  assert.ok(row, `job ${id} has a row`);
  return row;
};

const platformIdsOf = async (id: string) => {
  const row = await rowOf(id);
  assert.ok(row.anthropicSessionId && row.vaultId, "the job has its platform half");
  return { row, sessionId: row.anthropicSessionId, vaultId: row.vaultId };
};

const sessionIdOf = async (id: string) => {
  const { sessionId } = await platformIdsOf(id);
  return sessionId;
};

const jobManifest = definePluginManifest({
  category: "data",
  description: "Starts jobs.",
  icon: "wrench",
  id: "job-kit",
  name: "Job kit",
  tier: "default",
});

const jobKit = definePluginServer(jobManifest, (api) => {
  api.actions.register({
    description: "Starts a fill job on the object.",
    execute: async ({ ctx, input, target }) => ({
      job: await ctx.agent.startJob({
        kind: "fill",
        objectId: target.object.id,
        task: input.task,
        title: "Fill the industry",
        total: 12,
      }),
      kind: "job",
      message: "Started",
    }),
    icon: "sparkles",
    id: "fill",
    input: z.object({ task: z.string() }),
    target: "object",
    title: "Fill",
  });
});

describe("budgets", () => {
  test("a fill's grows with its records between a floor and a cap; an import's is fixed", () => {
    assert.equal(jobBudgetCents("fill", null), 200);
    assert.equal(jobBudgetCents("fill", 100), 500);
    assert.equal(jobBudgetCents("fill", 100_000), FILL_BUDGET_MAX_CENTS);
    assert.equal(jobBudgetCents("import", 1000), IMPORT_BUDGET_CENTS);
  });
});

describe("jobs", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";
  let companies = "";
  let fake: FakeAgentPlatform;
  let background: (() => Promise<void>)[] = [];
  let runtime: AgentRuntime;

  const afterResponse = async () => {
    const tasks = background;
    background = [];
    await Promise.all(tasks.map((task) => task()));
  };

  const memberWorkspace = () =>
    createWorkspaceContext({
      actor: { id: memberId, name: "Mo", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: memberId,
    });

  const started = (task = "Fill the industry of each company.") =>
    startJob(runtime, fixture.workspace, {
      kind: "fill",
      objectId: "companies",
      task,
      title: "Fill industry",
      total: 40,
    });

  const synced = async (id: string) => syncAgentSession(runtime, await rowOf(id));

  const statusAfterSync = async (id: string) => {
    const row = await synced(id);
    return row?.status;
  };

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.organizationId, "member", "Mo");
    await connectSalesSample(fixture.organizationId);
    const object = await db.query.crmObject.findFirst({
      where: { organizationId: fixture.organizationId, slug: "companies" },
    });
    assert.ok(object);
    companies = object.id;
    fake = createFakeAgentPlatform();
  });

  beforeEach(() => {
    fake.respond(() => []);
    background = [];
    runtime = {
      background: (task) => {
        background.push(task);
      },
      platform: fake,
    };
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(eq(user.id, memberId));
    await closeTestPools();
  });

  test("a start provisions the job for its person, with the call's scope, and tells it what it is", async () => {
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
    const { row, sessionId, vaultId } = await platformIdsOf(job.id);
    assert.deepEqual(row.principal, { kind: "person", scope: "admin", userId: fixture.userId });
    assert.deepEqual(row.spec, { task: "Fill the industry of each company." });
    assert.equal(fake.created(sessionId).budgetCents, job.budgetCents);
    const [system, message] = fake.sent(sessionId);
    const context = system?.kind === "system" ? system.text : "";
    assert.match(context, /a job, not a conversation.*Jo/su);
    assert.match(context, /up to 40 records, more than 20: start a workflow run/u);
    assert.deepEqual(message, { kind: "message", text: "Fill the industry of each company." });
    const [credential] = fake.credentials(vaultId);
    assert.ok(credential);
    const acting = await authenticateAgentToken(credential.token);
    assert.ok(acting.ok);
  });

  test("a job keeps the scope of the call that started it", async () => {
    const job = await startJob(
      runtime,
      {
        ...apiKeyWorkspace(fixture.organizationId, "write"),
        role: "owner",
        userId: fixture.userId,
      },
      { kind: "import", task: "Find companies", title: "Import" },
    );
    const row = await rowOf(job.id);
    assert.deepEqual(row.principal, { kind: "person", scope: "write", userId: fixture.userId });
    assert.equal(job.budgetCents, IMPORT_BUDGET_CENTS);
  });

  test("a job can't start from another job, from work no member started, or with AI off", async () => {
    const inJob = createWorkspaceContext({
      actor: { id: fixture.userId, name: "AI fill", type: "agent" },
      agentSession: { id: randomUUID(), kind: "fill" },
      organizationId: fixture.organizationId,
      role: "owner",
      userId: fixture.userId,
    });
    const request = { kind: "fill", task: "Fill", title: "Fill" } as const;
    await assert.rejects(startJob(runtime, inJob, request), hasCode("FORBIDDEN"));
    const noMember = createWorkspaceContext({
      actor: { id: fixture.userId, name: "Jo", type: "user" },
      organizationId: fixture.organizationId,
      userId: fixture.userId,
    });
    await assert.rejects(startJob(runtime, noMember, request), hasCode("FORBIDDEN"));
    await assert.rejects(
      startJob(null, fixture.workspace, request),
      hasCode("PRECONDITION_FAILED"),
    );
  });

  test("a job whose plugin is off is refused before anything is made", async () => {
    const rows = () =>
      db
        .select({ id: agentSession.id })
        .from(agentSession)
        .where(eq(agentSession.organizationId, fixture.organizationId));
    const existing = await rows();
    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "ai-enrich" });
    try {
      await assert.rejects(
        started(),
        hasCode("PRECONDITION_FAILED", /The AI fields plugin \(ai-enrich\) is turned off/u),
      );
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "ai-enrich" });
    }
    assert.deepEqual(await rows(), existing);
  });

  test("a start the platform refuses leaves no job: what it made goes after the response", async () => {
    const listed = await listJobs(runtime, fixture.workspace, {});
    let vaultId = "";
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        createSession: () => Promise.reject(new AgentPlatformError("unavailable", "timed out")),
        createVault: async (input) => {
          const vault = await fake.createVault(input);
          vaultId = vault.id;
          return vault;
        },
      },
    };
    await assert.rejects(started(), hasCode("SERVICE_UNAVAILABLE"));
    assert.deepEqual(await listJobs(runtime, fixture.workspace, {}), listed);
    await afterResponse();
    assert.throws(() => fake.credentials(vaultId), { name: "AgentPlatformError" });
  });

  test("a plugin action answers with the job it started", async () => {
    const registry = createPluginRegistry([jobManifest], { "job-kit": jobKit });
    const result = await runPluginAction(
      fixture.workspace,
      {
        actionId: "fill",
        input: { task: "Do it" },
        pluginId: "job-kit",
        target: { object: "companies" },
      },
      jobStarter(runtime, fixture.workspace),
      { registry },
    );
    assert.equal(result.kind, "job");
    assert.ok(result.kind === "job");
    assert.equal(result.message, "Started");
    assert.deepEqual(
      [result.job.title, result.job.objectId, result.job.progress],
      ["Fill the industry", companies, { done: 0, total: 12 }],
    );
    const { sessionId } = await platformIdsOf(result.job.id);
    const [system] = fake.sent(sessionId);
    assert.doesNotMatch(
      system?.kind === "system" ? system.text : "",
      /start a workflow run/u,
      "a few records need no fan-out",
    );
  });

  test("its progress counts the records its session created or changed; the list is by object", async () => {
    const job = await started();
    const entry = (
      recordId: string,
      kind: "comment" | "record_updated",
    ): typeof activity.$inferInsert => ({
      actor: { id: fixture.userId, name: "AI fill", type: "agent" },
      agentSessionId: job.id,
      kind,
      objectId: companies,
      organizationId: fixture.organizationId,
      payload:
        kind === "comment"
          ? { message: "Source: example.com" }
          : { changes: [{ after: "Fintech", attributeId: "industry", before: null }] },
      recordId,
    });
    await db
      .insert(activity)
      .values([
        entry("1", "record_updated"),
        entry("2", "record_updated"),
        entry("2", "record_updated"),
        entry("3", "record_updated"),
        entry("3", "comment"),
        entry("4", "comment"),
      ]);
    const read = await getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 });
    assert.deepEqual(read.progress, { done: 3, total: 40 });
    const listed = await listJobs(runtime, fixture.workspace, { object: "companies" });
    assert.ok(listed.some((listedJob) => listedJob.id === job.id && listedJob.progress.done === 3));
    const people = await listJobs(runtime, fixture.workspace, { object: "people" });
    assert.ok(!people.some((listedJob) => listedJob.id === job.id));
  });

  test("what its session writes through the router counts as its progress", async () => {
    const job = await started();
    const asJob = routerClientFor({
      agentSessionId: job.id,
      kind: "agent",
      organizationId: fixture.organizationId,
      role: "owner",
      sessionKind: "fill",
      userId: fixture.userId,
    });
    const { attributes } = await getObject(fixture.workspace, "companies");
    const nameId = attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    const { records } = await asJob.records.create({
      object: "companies",
      records: [{ values: { [nameId]: "Filled Co" } }, { values: { [nameId]: "Found Co" } }],
      workspace: fixture.slug,
    });
    const [filled] = records;
    assert.ok(filled);
    await asJob.records.update({
      object: "companies",
      recordId: filled.id,
      values: { [nameId]: "Filled Co, Inc." },
      workspace: fixture.slug,
    });
    const read = await getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 });
    assert.deepEqual(read.progress, { done: 2, total: 40 });
  });

  test("at the end of its turn it is done, unless a workflow run it started is open; then it is released", async () => {
    const job = await started();
    const { sessionId, vaultId } = await platformIdsOf(job.id);
    fake.emit(sessionId, [
      { kind: "workflowRunCreated", name: "fill", runId: "wfr_1" },
      { costCents: 120, kind: "usage" },
      { kind: "idle", stopReason: { kind: "endTurn" } },
    ]);
    assert.equal(await statusAfterSync(job.id), "running");
    fake.emit(sessionId, [
      { kind: "workflowRunEnded", outcome: "completed", runId: "wfr_1" },
      { kind: "idle", stopReason: { kind: "endTurn" } },
    ]);
    const ended = await synced(job.id);
    assert.deepEqual(
      [ended?.status, ended?.stopReason, ended?.costCents],
      ["ended", "endTurn", 120],
    );
    const read = await getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 });
    assert.deepEqual([read.status, "canCancel" in read, read.costCents], ["done", false, 120]);

    await afterResponse();
    assert.equal(await fake.getSession(sessionId), null);
    assert.throws(() => fake.credentials(vaultId), { name: "AgentPlatformError" });
    const released = await rowOf(job.id);
    assert.deepEqual([released.anthropicSessionId, released.vaultId], [null, null]);
    assert.equal(await statusAfterSync(job.id), "ended", "a later delivery changes nothing");
  });

  test("a step it waits on a person for is denied: nobody watches a job", async () => {
    const job = await started();
    const { sessionId } = await platformIdsOf(job.id);
    fake.emit(sessionId, [
      {
        id: "sevt_ask",
        input: {},
        kind: "toolUse",
        name: "records_delete",
        permission: "ask",
        runner: { kind: "mcp", server: "dataembed" },
        threadId: null,
      },
      { kind: "idle", stopReason: { eventIds: ["sevt_ask"], kind: "requiresAction" } },
    ]);
    assert.equal(await statusAfterSync(job.id), "running");
    assert.deepEqual(fake.sent(sessionId).at(-1), {
      denyMessage: UNATTENDED_DENIAL,
      kind: "toolConfirmation",
      result: "deny",
      toolUseId: "sevt_ask",
    });
    const sent = fake.sent(sessionId).length;
    assert.equal(await statusAfterSync(job.id), "running");
    assert.equal(fake.sent(sessionId).length, sent, "a repeat sends nothing new");
  });

  test("out of budget it ends there; any other stop is a failure", async () => {
    const spent = await started();
    fake.emit(await sessionIdOf(spent.id), [
      { kind: "idle", stopReason: { kind: "budgetReached" } },
    ]);
    await synced(spent.id);
    const failing = await started();
    fake.emit(await sessionIdOf(failing.id), [
      { kind: "idle", stopReason: { kind: "retriesExhausted" } },
    ]);
    await synced(failing.id);
    const [outOfBudget, failed] = await Promise.all(
      [spent, failing].map((job) =>
        getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 }),
      ),
    );
    assert.deepEqual([outOfBudget?.status, failed?.status], ["outOfBudget", "failed"]);
  });

  test("a wait answers as soon as the job ends", async () => {
    const job = await started();
    const { sessionId } = await platformIdsOf(job.id);
    setTimeout(() => {
      fake.emit(sessionId, [{ kind: "idle", stopReason: { kind: "endTurn" } }]);
    }, 50);
    const startedAt = Date.now();
    const ended = await getJob(
      runtime,
      fixture.workspace,
      { job: job.id, waitSeconds: 10 },
      { sync: true },
    );
    assert.equal(ended.status, "done");
    assert.ok(Date.now() - startedAt < 5000);
  });

  test("a cancel is for whoever started it or an admin; at work, it is told to stop and ends at rest", async () => {
    const job = await started();
    const { sessionId, vaultId } = await platformIdsOf(job.id);
    await assert.rejects(cancelJob(runtime, memberWorkspace(), job.id), hasCode("FORBIDDEN"));
    const [credential] = fake.credentials(vaultId);
    assert.ok(credential);

    fake.emit(sessionId, [{ kind: "status", status: "running" }]);
    const stopping = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(stopping.status, "stopping");
    assert.ok(!("canCancel" in stopping));
    assert.deepEqual(
      fake
        .sent(sessionId)
        .slice(-2)
        .map((event) => event.kind),
      ["interrupt", "message"],
    );
    const refused = await authenticateAgentToken(credential.token);
    assert.ok(!refused.ok, "its token is refused at once");

    fake.emit(sessionId, [{ kind: "idle", stopReason: { kind: "endTurn" } }]);
    await synced(job.id);
    const cancelled = await getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 });
    assert.equal(cancelled.status, "cancelled");
  });

  test("a job at rest is cancelled at once, and stays as it ended", async () => {
    const job = await started();
    const cancelled = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(cancelled.status, "cancelled");
    const again = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(again.status, "cancelled");
    await afterResponse();
    const released = await rowOf(job.id);
    assert.equal(released.anthropicSessionId, null);
  });

  test("a cancel as it starts ends it once it has started, and releases it", async () => {
    const midStart: Job[] = [];
    let sessionId = "";
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        sendEvents: async (id, events) => {
          const sent = await fake.sendEvents(id, events);
          if (sessionId === "") {
            sessionId = id;
            const row = await db.query.agentSession.findFirst({
              where: { anthropicSessionId: id },
            });
            assert.ok(row);
            midStart.push(await cancelJob(runtime, fixture.workspace, row.id));
          }
          return sent;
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

    await afterResponse();
    const row = await rowOf(job.id);
    assert.deepEqual(
      [row.status, row.stopReason, row.anthropicSessionId, row.vaultId],
      ["ended", "cancelled", null, null],
    );
    assert.ok(row.endedAt);
    assert.equal(await fake.getSession(sessionId), null);
    const listed = await listJobs(runtime, fixture.workspace, {});
    assert.equal(listed.find((listedJob) => listedJob.id === job.id)?.status, "cancelled");
  });

  test("a stale copy can't bring a finished job back", async () => {
    const job = await started();
    const { sessionId } = await platformIdsOf(job.id);
    const stale = await rowOf(job.id);
    const cancelled = await cancelJob(runtime, fixture.workspace, job.id);
    assert.equal(cancelled.status, "cancelled");
    fake.emit(sessionId, [{ kind: "status", status: "running" }]);
    const answered = await syncAgentSession(runtime, stale);
    assert.deepEqual([answered?.status, answered?.stopReason], ["ended", "cancelled"]);
    const row = await rowOf(job.id);
    assert.deepEqual([row.status, row.stopReason], ["ended", "cancelled"]);
  });

  test("a stop this code doesn't know is a failure, never done", async (t) => {
    t.mock.method(console, "warn", () => {});
    const job = await started();
    fake.emit(await sessionIdOf(job.id), [
      { kind: "idle", stopReason: { kind: "other", type: "brand_new" } },
    ]);
    const ended = await synced(job.id);
    assert.deepEqual([ended?.status, ended?.stopReason], ["failed", "other"]);
    const read = await getJob(runtime, fixture.workspace, { job: job.id, waitSeconds: 0 });
    assert.equal(read.status, "failed");
  });

  test("another workspace's job is not found", async () => {
    const job = await started();
    const other = await createTestWorkspace("Ollie");
    try {
      await assert.rejects(
        getJob(runtime, other.workspace, { job: job.id, waitSeconds: 0 }),
        hasCode("NOT_FOUND"),
      );
      await assert.rejects(cancelJob(runtime, other.workspace, job.id), hasCode("NOT_FOUND"));
    } finally {
      await other.remove();
    }
  });
});
