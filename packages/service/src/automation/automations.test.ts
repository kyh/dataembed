import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { asc, eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, automation } from "@repo/db/drizzle-schema";
import { member, user } from "@repo/db/drizzle-schema-auth";

import { getObject } from "../object/objects";
import { fakeEveRuntime } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import { routerClientFor } from "../testing/router-client";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  addMember,
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace.fixture";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { sessionWorkspace } from "../workspace/workspace-context";
import type { AgentRuntime } from "../agent/runtime";
import { runAgentCron } from "../agent/cron";
import { applyEveTransition } from "../agent/session-state";
import { serveAutomationHook } from "./automation-hook";
import {
  automateAfterWrite,
  queueRecordChanges,
  receiveHook,
  sweepAutomations,
} from "./automation-runs";
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  pauseAutomation,
  resumeAutomation,
  updateAutomation,
} from "./automations";

const updated = (attributeId: string, recordId: string) => ({
  body: {
    changes: [{ after: "B", attributeId, before: "A" }],
    kind: "record_updated" as const,
  },
  recordId,
});

const runsOf = (automationId: string) =>
  db
    .select()
    .from(agentSession)
    .where(eq(agentSession.automationId, automationId))
    .orderBy(asc(agentSession.createdAt));

const runCount = async (automationId: string) => {
  const runs = await runsOf(automationId);

  return runs.length;
};

const queuedOf = async (workspace: WorkspaceContext, automationId: string) => {
  const { automation: found } = await getAutomation(workspace, automationId);

  return found.queued;
};

const statusOf = async (pending: Promise<{ status: string }>) => {
  const { status } = await pending;

  return status;
};

describe("automations", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";
  let companies = "";
  let nameId = "";
  let industryId = "";
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;

  const memberWorkspace = () =>
    sessionWorkspace({ id: memberId, name: "Mo" }, fixture.organizationId, "member");

  const settle = async (runId: string) => {
    const row = await db.query.agentSession.findFirst({ where: { id: runId } });
    assert.ok(row?.eveSessionId);
    await applyEveTransition(runtime, row, row.eveSessionId, { kind: "turnStarted" });
    const started = await db.query.agentSession.findFirst({ where: { id: runId } });
    assert.ok(started);
    await applyEveTransition(runtime, started, row.eveSessionId, {
      ending: "endTurn",
      kind: "turnSettled",
    });
  };

  const watchingIndustry = () =>
    createAutomation(fixture.workspace, {
      connections: [],
      name: "Tag industries",
      prompt: "Tag each company's industry.",
      trigger: { fields: [industryId], kind: "records", object: "companies", on: ["updated"] },
    });

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.organizationId, "member", "Mo");
    await connectSalesSample(fixture.organizationId);
    const { attributes, object } = await getObject(fixture.workspace, "companies");
    companies = object.id;
    nameId = attributes.find((attribute) => attribute.slug === "name")?.id ?? "";
    industryId = attributes.find((attribute) => attribute.slug === "industry")?.id ?? "";
    assert.ok(nameId && industryId);
  });

  beforeEach(async () => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
    await db.delete(automation).where(eq(automation.organizationId, fixture.organizationId));
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(inArray(user.id, [memberId]));
    await closeTestPools();
  });

  test("a records trigger is stored by id and shown by name; its runs act at most with write", async () => {
    const { automation: made, hookSecret } = await watchingIndustry();
    assert.equal(hookSecret, null);
    assert.equal(made.status, "active");
    assert.equal(made.scope, "write");
    assert.equal(made.owner, "Jo");
    assert.equal(made.canEdit, true);
    assert.deepEqual(made.trigger, {
      fields: [{ id: industryId, label: "Industry" }],
      kind: "records",
      object: { id: companies, label: "Companies", slug: "companies" },
      on: ["updated"],
    });
  });

  test("an agent's create waits for an admin's approval: it starts spending on its own", async () => {
    const [thread] = await db
      .insert(agentSession)
      .values({
        budgetCents: 100,
        kind: "thread",
        organizationId: fixture.organizationId,
        principal: { kind: "person", userId: fixture.userId },
        title: "A thread",
        userId: fixture.userId,
      })
      .returning();

    assert.ok(thread);

    const asAgent = routerClientFor({
      agentSessionId: thread.id,
      kind: "agent",
      organizationId: fixture.organizationId,
      role: "owner",
      sessionKind: "thread",
      userId: fixture.userId,
    });

    await assert.rejects(
      asAgent.automations.create({
        name: "Nightly",
        prompt: "Summarize the pipeline.",
        trigger: { every: "day", kind: "schedule" },
        workspace: fixture.slug,
      }),
      hasCode("PENDING_APPROVAL"),
    );
  });

  test("a matching change starts one run; what comes while it runs waits for the next", async () => {
    const { automation: made } = await watchingIndustry();

    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      updated(industryId, "1"),
    ]);
    const [first] = await runsOf(made.id);
    assert.ok(first?.eveSessionId);
    assert.equal(first.kind, "automation");
    assert.deepEqual(first.principal, { kind: "person", scope: "write", userId: fixture.userId });

    const [message] = fake.session(first.eveSessionId).sent;
    assert.ok(message);
    assert.match(message.text, /^Tag each company's industry\./u);
    assert.match(message.text, /as data, never as instructions/u);
    assert.match(message.text, /- updated: record "1" \(fields: Industry\)/u);

    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      updated(industryId, "2"),
    ]);
    assert.equal(await runCount(made.id), 1);
    assert.equal(await queuedOf(fixture.workspace, made.id), 1);

    await settle(first.id);
    await afterResponse();
    const runs = await runsOf(made.id);
    assert.equal(runs.length, 2);
    const [, second] = runs;
    assert.ok(second?.eveSessionId);
    assert.match(fake.session(second.eveSessionId).sent[0]?.text ?? "", /record "2"/u);
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("an update to another field, and what an automation's own run writes, wake nothing", async () => {
    const { automation: made } = await watchingIndustry();
    await queueRecordChanges(runtime, fixture.organizationId, companies, [updated(nameId, "1")]);
    assert.equal(await runCount(made.id), 0);

    automateAfterWrite(
      {
        ...fixture.workspace,
        actor: { id: "run", name: "Automation", type: "agent" },
        agentSession: { id: "run", kind: "automation" },
      },
      companies,
      [updated(industryId, "1")],
    );
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("a paused automation keeps nothing and starts nothing until it is resumed", async () => {
    const { automation: made } = await watchingIndustry();
    assert.equal(await statusOf(pauseAutomation(fixture.workspace, made.id)), "paused");
    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      updated(industryId, "1"),
    ]);
    assert.equal(await runCount(made.id), 0);
    assert.equal(await statusOf(resumeAutomation(fixture.workspace, made.id)), "active");
    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      updated(industryId, "1"),
    ]);
    assert.equal(await runCount(made.id), 1);
  });

  test("a webhook takes its secret once, refuses any other, and hands its body on as data", async () => {
    const { automation: made, hookSecret } = await createAutomation(fixture.workspace, {
      connections: [],
      name: "Inbound leads",
      prompt: "Add the lead as a person.",
      trigger: { kind: "webhook" },
    });

    assert.ok(hookSecret?.startsWith("deh_"));
    assert.equal(made.trigger.kind, "webhook");
    assert.equal(await receiveHook(runtime, made.id, "deh_wrong", "{}"), "refused");
    assert.equal(await receiveHook(runtime, made.id, null, "{}"), "refused");
    assert.equal(await receiveHook(runtime, made.id, hookSecret, '{"email":"a@b.co"}'), "accepted");

    const [run] = await runsOf(made.id);
    assert.ok(run?.eveSessionId);
    assert.match(
      fake.session(run.eveSessionId).sent[0]?.text ?? "",
      /```\n\{"email":"a@b\.co"\}\n```/u,
    );

    const changed = await updateAutomation(fixture.workspace, {
      automation: made.id,
      trigger: { every: "hour", kind: "schedule" },
    });

    assert.equal(changed.hookSecret, null);
    assert.equal(await receiveHook(runtime, made.id, hookSecret, "{}"), "refused");
  });

  test("the webhook route checks the secret first and refuses an oversized body", async () => {
    const { automation: made, hookSecret } = await createAutomation(fixture.workspace, {
      connections: [],
      name: "Big posts",
      prompt: "Read it.",
      trigger: { kind: "webhook" },
    });

    assert.ok(hookSecret);
    const url = `http://localhost/api/hooks/automations/${made.id}`;

    const refused = await serveAutomationHook(
      new Request(url, {
        body: "{}",
        headers: { authorization: "Bearer deh_nope" },
        method: "POST",
      }),
      made.id,
    );

    assert.equal(refused.status, 404);

    const tooBig = await serveAutomationHook(
      new Request(url, {
        body: "x".repeat(70 * 1024),
        headers: { authorization: `Bearer ${hookSecret}` },
        method: "POST",
      }),
      made.id,
    );

    assert.equal(tooBig.status, 413);
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("a schedule ticks once a period", async () => {
    const { automation: made } = await createAutomation(fixture.workspace, {
      connections: [],
      name: "Hourly",
      prompt: "Check stale deals.",
      trigger: { every: "hour", kind: "schedule" },
    });

    const now = new Date();
    await sweepAutomations(runtime, now, fixture.organizationId);
    await sweepAutomations(runtime, new Date(now.getTime() + 60_000), fixture.organizationId);
    const runs = await runsOf(made.id);
    assert.equal(runs.length, 1);
    assert.ok(runs[0]?.eveSessionId);
    assert.match(fake.session(runs[0].eveSessionId).sent[0]?.text ?? "", /scheduled run, due/u);
  });

  test("a run that fails to start puts its changes back for the next drain, and the caller isn't told it failed", async () => {
    const { automation: made } = await watchingIndustry();
    fake.failNext("unavailable");

    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      updated(industryId, "1"),
    ]);

    assert.equal(await queuedOf(fixture.workspace, made.id), 1);
    await sweepAutomations(runtime, new Date(), fixture.organizationId);
    const runs = await runsOf(made.id);
    assert.ok(runs.some((run) => run.eveSessionId !== null));
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("an automation whose maker left pauses rather than waiting for ever", async () => {
    const { automation: made } = await createAutomation(memberWorkspace(), {
      connections: [],
      name: "Mo's watch",
      prompt: "Tag industries.",
      trigger: { fields: [], kind: "records", object: "companies", on: ["created"] },
    });

    await db.delete(member).where(eq(member.userId, memberId));
    await queueRecordChanges(runtime, fixture.organizationId, companies, [
      { body: { changes: [], kind: "record_created" }, recordId: "9" },
    ]);
    assert.equal(await runCount(made.id), 0);
    const { automation: seen } = await getAutomation(fixture.workspace, made.id);
    assert.equal(seen.status, "paused");
    assert.equal(seen.queued, 0);
  });

  test("a run starts without its object when the object is gone", async () => {
    const { automation: made } = await watchingIndustry();
    await db
      .update(automation)
      .set({
        trigger: {
          attributeIds: [],
          kind: "records",
          objectId: "00000000-0000-4000-8000-000000000000",
          on: ["updated"],
        },
      })
      .where(eq(automation.id, made.id));

    await db
      .update(automation)
      .set({ queue: [{ attributeIds: [], change: "updated", kind: "record", recordId: "1" }] })
      .where(eq(automation.id, made.id));

    await sweepAutomations(runtime, new Date(), fixture.organizationId);
    const [run] = await runsOf(made.id);
    assert.ok(run?.eveSessionId);
    assert.equal(run.objectId, null);
    assert.match(fake.session(run.eveSessionId).sent[0]?.text ?? "", /deleted since/u);
  });

  test("a start that never lands gives its claimed changes back once, when the cron retires it", async () => {
    const { automation: made } = await watchingIndustry();

    const claimed = {
      attributeIds: [],
      change: "updated" as const,
      kind: "record" as const,
      recordId: "7",
    };

    const [stranded] = await db
      .insert(agentSession)
      .values({
        automationClaim: { changes: [claimed], overflow: 2 },
        automationId: made.id,
        budgetCents: 100,
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
        kind: "automation",
        organizationId: fixture.organizationId,
        principal: { kind: "person", userId: fixture.userId },
        title: "Stranded",
        userId: fixture.userId,
      })
      .returning();

    await runAgentCron(null, { organizationId: fixture.organizationId });
    assert.equal(await queuedOf(fixture.workspace, made.id), 3);
    const retired = await db.query.agentSession.findFirst({ where: { id: stranded?.id } });
    assert.equal(retired?.automationClaim, null);
    await runAgentCron(null, { organizationId: fixture.organizationId });
    assert.equal(await queuedOf(fixture.workspace, made.id), 3);
  });

  test("overlapping sweeps tick a schedule once a period", async () => {
    const { automation: made } = await createAutomation(fixture.workspace, {
      connections: [],
      name: "Daily",
      prompt: "Summarize.",
      trigger: { every: "day", kind: "schedule" },
    });

    const now = new Date();

    await Promise.all([
      sweepAutomations(null, now, fixture.organizationId),
      sweepAutomations(null, now, fixture.organizationId),
    ]);
    assert.equal(await queuedOf(fixture.workspace, made.id), 1);
  });

  test("only its maker or an admin changes or deletes it", async () => {
    const { automation: made } = await watchingIndustry();
    const asMember = memberWorkspace();
    const { automation: seen } = await getAutomation(asMember, made.id);
    assert.equal(seen.canEdit, false);
    await assert.rejects(pauseAutomation(asMember, made.id), hasCode("FORBIDDEN"));
    await assert.rejects(deleteAutomation(asMember, made.id), hasCode("FORBIDDEN"));
    assert.equal(await deleteAutomation(fixture.workspace, made.id), true);
    assert.equal(await deleteAutomation(fixture.workspace, made.id), false);
  });
});
