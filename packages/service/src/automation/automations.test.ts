import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { asc, eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, automations } from "@repo/db/drizzle-schema";
import { members, users } from "@repo/db/drizzle-schema-auth";

import { runAgentCron } from "../agent/cron.ts";
import { saveEveFact } from "../agent/eve-agent.ts";
import { AgentPlatformError } from "../agent/platform.ts";
import { purgeAgentSession } from "../agent/retire.ts";
import type { AgentRuntime } from "../agent/runtime.ts";
import { applyEveTransition, markStarted, requestCancel } from "../agent/session-state.ts";
import { removeMember } from "../member/members.ts";
import { getObject } from "../object/objects.ts";
import { createWorkspacePlugin, resetWorkspacePlugin } from "../plugin/workspace-plugins.ts";
import { fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, hasCode, violatesCheck } from "../testing/errors.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { backendOf, waiterOn } from "../testing/row-locks.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  addMember,
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { serveAutomationHook } from "./automation-hook.ts";
import {
  automateAfterWrite,
  hookAccepts,
  queueRecordChanges,
  receiveHook,
  sweepAutomations,
} from "./automation-runs.ts";
import {
  createAutomation,
  deleteAutomation,
  getAutomation,
  pauseAutomation,
  resumeAutomation,
  updateAutomation,
} from "./automations.ts";

const updated = (fieldId: string, recordId: string) => ({
  body: {
    changes: [{ after: "B", before: "A", fieldId }],
    kind: "record_updated" as const,
  },
  recordId,
});

const soloProfiles = (id: string) => ({
  description: "Profiles for one person.",
  icon: "list-checks",
  id,
  name: "Mine",
  profiles: [{ id: "solo", title: "Solo" }],
});

const runsOf = (automationId: string) =>
  db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.automationId, automationId))
    .orderBy(asc(agentSessions.createdAt));

const runCount = async (automationId: string) => {
  const runs = await runsOf(automationId);

  return runs.length;
};

const queuedOf = async (workspace: WorkspaceContext, automationId: string) => {
  const { automation: found } = await getAutomation(workspace, automationId);

  return found.queued;
};

const triggerNow = async (automationId: string) => {
  const row = await db.query.automations.findFirst({ where: { id: automationId } });
  assert.ok(row);

  return row.trigger;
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

  const standingOf = async (automationId: string) => {
    const { automation: found } = await getAutomation(fixture.workspace, automationId);

    return found.status;
  };

  const memberWorkspace = () =>
    sessionWorkspace({ id: memberId, name: "Mo" }, fixture.workspaceId, "member");

  const settle = async (runId: string) => {
    const row = await db.query.agentSessions.findFirst({ where: { id: runId } });
    assert.ok(
      row !== undefined &&
        row.eveSessionId !== undefined &&
        row.eveSessionId !== null &&
        row.eveSessionId !== "",
    );
    await applyEveTransition(runtime, row, row.eveSessionId, { kind: "turnStarted" });
    const started = await db.query.agentSessions.findFirst({ where: { id: runId } });
    assert.ok(started);
    await applyEveTransition(runtime, started, row.eveSessionId, {
      endReason: "endTurn",
      kind: "turnSettled",
    });
  };

  const watchingIndustry = async () =>
    await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Tag industries",
      prompt: "Tag each company's industry.",
      trigger: { fields: [industryId], kind: "records", object: "companies", on: ["updated"] },
    });

  const answerIsLost = (beforeTurn?: (agentSessionId: string) => Promise<void>) => {
    fake.onFact(async (fact) => {
      if (fact.event.type === "session.started") {
        await beforeTurn?.(fact.auth.attributes.agentSessionId);
      }

      await saveEveFact(fact, runtime);

      if (fact.event.type === "delivery.consumed") {
        fake.onFact(async (later) => {
          await saveEveFact(later, runtime);
        });
        throw new AgentPlatformError("unavailable", "the connection was reset");
      }
    });
  };

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.workspaceId, "member", "Mo");
    await connectSalesDemo(fixture.workspaceId);
    const { fields, object } = await getObject(fixture.workspace, "companies");
    companies = object.id;
    nameId = fields.find((field) => field.slug === "name")?.id ?? "";
    industryId = fields.find((field) => field.slug === "industry")?.id ?? "";
    assert.ok(nameId && industryId);
  });

  beforeEach(async () => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
    await db.delete(automations).where(eq(automations.workspaceId, fixture.workspaceId));
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(inArray(users.id, [memberId]));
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
      .insert(agentSessions)
      .values({
        budgetCents: 100,
        kind: "thread",
        workspaceId: fixture.workspaceId,
        title: "A thread",
        userId: fixture.userId,
      })
      .returning();

    assert.ok(thread);

    const asAgent = routerClientFor({
      agentSessionId: thread.id,
      kind: "agent_session",
      role: "owner",
      scope: null,
      workspaceId: fixture.workspaceId,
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

    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "1")]);
    const [first] = await runsOf(made.id);
    assert.ok(
      first !== undefined &&
        first.eveSessionId !== undefined &&
        first.eveSessionId !== null &&
        first.eveSessionId !== "",
    );
    assert.equal(first.kind, "automation");
    assert.deepEqual([first.scope, first.userId], ["write", fixture.userId]);
    assert.equal(first.automationClaim, null, "a run that started holds no claim");

    const [message] = fake.session(first.eveSessionId).sent;
    assert.ok(message);
    assert.match(message.text, /^Tag each company's industry\./u);
    assert.match(message.text, /as data, never as instructions/u);
    assert.match(message.text, /- updated: record "1" \(fields: Industry\)/u);

    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "2")]);
    assert.equal(await runCount(made.id), 1);
    assert.equal(await queuedOf(fixture.workspace, made.id), 1);

    await settle(first.id);
    await afterResponse();
    const runs = await runsOf(made.id);
    assert.equal(runs.length, 2);
    const [, second] = runs;
    assert.ok(
      second !== undefined &&
        second.eveSessionId !== undefined &&
        second.eveSessionId !== null &&
        second.eveSessionId !== "",
    );
    assert.match(fake.session(second.eveSessionId).sent[0]?.text ?? "", /record "2"/u);
    assert.deepEqual(
      runs.map((run) => run.automationClaim),
      [null, null],
      "a run that settled holds no claim",
    );
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("an update to another field, and what an automation's own run writes, wake nothing", async () => {
    const { automation: made } = await watchingIndustry();
    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(nameId, "1")]);
    assert.equal(await runCount(made.id), 0);

    automateAfterWrite(
      {
        ...fixture.workspace,
        actor: { id: "run", kind: "agent_session", name: "Automation" },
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
    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "1")]);
    assert.equal(await runCount(made.id), 0);
    assert.equal(await statusOf(resumeAutomation(fixture.workspace, made.id)), "active");
    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "1")]);
    assert.equal(await runCount(made.id), 1);
  });

  test("a webhook takes its secret once, refuses any other, and hands its body on as data", async () => {
    const { automation: made, hookSecret } = await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Inbound leads",
      prompt: "Add the lead as a person.",
      trigger: { kind: "webhook" },
    });

    assert.ok(hookSecret?.startsWith("deh_") === true);
    assert.equal(made.trigger.kind, "webhook");
    assert.equal(await receiveHook(runtime, made.id, "deh_wrong", "{}"), "refused");
    assert.equal(await receiveHook(runtime, made.id, null, "{}"), "refused");
    assert.equal(await receiveHook(runtime, made.id, hookSecret, '{"email":"a@b.co"}'), "accepted");

    const [run] = await runsOf(made.id);
    assert.ok(
      run !== undefined &&
        run.eveSessionId !== undefined &&
        run.eveSessionId !== null &&
        run.eveSessionId !== "",
    );
    assert.match(
      fake.session(run.eveSessionId).sent[0]?.text ?? "",
      /```\n\{"email":"a@b\.co"\}\n```/u,
    );

    const changed = await updateAutomation(fixture.workspace, {
      automationId: made.id,
      trigger: { every: "hour", kind: "schedule" },
    });

    assert.equal(changed.hookSecret, null);
    assert.equal(await receiveHook(runtime, made.id, hookSecret, "{}"), "refused");
  });

  test("of two switches to a webhook at once, one shows a secret and the other is refused", async () => {
    const { automation: made } = await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Inbound leads",
      prompt: "Add the lead as a person.",
      trigger: { every: "day", kind: "schedule" },
    });

    const toWebhook = async () =>
      await updateAutomation(fixture.workspace, {
        automationId: made.id,
        trigger: { kind: "webhook" },
      });

    const { first, refused } = await db.transaction(async (tx) => {
      await tx.select().from(automations).where(eq(automations.id, made.id)).for("update");
      const switching = toWebhook();
      const writer = await waiterOn(await backendOf(tx));
      const late = assert.rejects(toWebhook(), hasCode("CONFLICT"));
      await waiterOn(writer);

      return { first: switching, refused: late };
    });

    const { hookSecret } = await first;
    await refused;
    assert.equal(await hookAccepts(made.id, hookSecret), true, "the secret shown works");
  });

  test("the webhook route checks the secret first and refuses an oversized body", async () => {
    const { automation: made, hookSecret } = await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Big posts",
      prompt: "Read it.",
      trigger: { kind: "webhook" },
    });

    assert.ok(hookSecret !== null && hookSecret !== "");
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
      mcpServers: [],
      name: "Hourly",
      prompt: "Check stale deals.",
      trigger: { every: "hour", kind: "schedule" },
    });

    const now = new Date();
    await sweepAutomations(runtime, now, fixture.workspaceId);
    await sweepAutomations(runtime, new Date(now.getTime() + 60_000), fixture.workspaceId);
    const runs = await runsOf(made.id);
    assert.equal(runs.length, 1);
    assert.ok(
      runs[0] !== undefined &&
        runs[0].eveSessionId !== undefined &&
        runs[0].eveSessionId !== null &&
        runs[0].eveSessionId !== "",
    );
    assert.match(fake.session(runs[0].eveSessionId).sent[0]?.text ?? "", /scheduled run, due/u);
  });

  test("its runs take its profile, and an update can drop it", async () => {
    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "How the desk works.",
        icon: "list-checks",
        id: "ws-automation-profiles",
        name: "Desk",
        profiles: [{ id: "tidy", instructions: "Change as little as you can.", title: "Tidy" }],
      },
    });

    const { automation: made } = await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Profiled",
      profile: "ws-automation-profiles/tidy",
      prompt: "Check stale deals.",
      trigger: { every: "hour", kind: "schedule" },
    });

    await sweepAutomations(runtime, new Date(), fixture.workspaceId);
    const [run] = await runsOf(made.id);
    assert.equal(run?.profile, "ws-automation-profiles/tidy");

    const { automation: dropped } = await updateAutomation(fixture.workspace, {
      automationId: made.id,
      profile: null,
    });

    assert.equal(dropped.profile, null);
    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-automation-profiles" });
  });

  test("an admin editing someone's automation is held to the profiles its maker sees", async () => {
    const asMember = memberWorkspace();

    await createWorkspacePlugin(asMember, { manifest: soloProfiles("ws-maker-profiles") });
    await createWorkspacePlugin(fixture.workspace, {
      manifest: soloProfiles("ws-editor-profiles"),
    });

    const { automation: made } = await createAutomation(asMember, {
      mcpServers: [],
      name: "Mo's",
      profile: "ws-maker-profiles/solo",
      prompt: "Check stale deals.",
      trigger: { every: "hour", kind: "schedule" },
    });

    const { automation: renamed } = await updateAutomation(fixture.workspace, {
      automationId: made.id,
      name: "Mo's,\nrenamed",
      profile: "ws-maker-profiles/solo",
    });

    assert.equal(renamed.name, "Mo's, renamed", "cleaned as a new one's is");
    assert.equal(
      renamed.profile,
      "ws-maker-profiles/solo",
      "unchanged, though the admin can't see it",
    );

    await assert.rejects(
      updateAutomation(fixture.workspace, {
        automationId: made.id,
        profile: "ws-editor-profiles/solo",
      }),
      hasCode("BAD_REQUEST"),
      "its runs, as Mo, couldn't load it",
    );

    await deleteAutomation(fixture.workspace, made.id);
    await resetWorkspacePlugin(asMember, { pluginId: "ws-maker-profiles" });
    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-editor-profiles" });
  });

  test("a run that fails to start puts its changes back for the next drain, and the caller isn't told it failed", async () => {
    const { automation: made } = await watchingIndustry();
    fake.failNext("unavailable");

    await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "1")]);

    assert.equal(await queuedOf(fixture.workspace, made.id), 1);
    await sweepAutomations(runtime, new Date(), fixture.workspaceId);
    const runs = await runsOf(made.id);
    assert.ok(runs.some((run) => run.eveSessionId !== null));
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  describe("a trigger changed while a run starts", () => {
    const onPeople = {
      fields: [],
      kind: "records" as const,
      object: "people",
      on: ["updated" as const],
    };

    test("drops a change still on its way to the queue", async () => {
      const made = [await watchingIndustry(), await watchingIndustry()];
      let edited: string | undefined;
      fake.onFact(async (fact) => {
        await saveEveFact(fact, runtime);

        if (edited === undefined) {
          const starting = await db.query.agentSessions.findFirst({
            where: { id: fact.auth.attributes.agentSessionId },
          });

          edited = made.find(({ automation }) => automation.id !== starting?.automationId)
            ?.automation.id;
          assert.ok(edited !== undefined);
          await updateAutomation(fixture.workspace, { automationId: edited, trigger: onPeople });
        }
      });

      await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "7")]);

      assert.ok(edited !== undefined);
      assert.equal(await runCount(edited), 0, "a company's id never runs as a person's");
      assert.equal(await queuedOf(fixture.workspace, edited), 0);
    });

    test("drops a webhook call accepted before it, still on its way to the queue", async () => {
      const { automation: made, hookSecret } = await createAutomation(fixture.workspace, {
        mcpServers: [],
        name: "Inbound leads",
        prompt: "Add the lead as a person.",
        trigger: { kind: "webhook" },
      });

      const { call } = await db.transaction(async (tx) => {
        await tx.select().from(automations).where(eq(automations.id, made.id)).for("update");
        const calling = receiveHook(runtime, made.id, hookSecret, "{}");
        await waiterOn(await backendOf(tx));
        await tx
          .update(automations)
          .set({ hookSecretHash: null, trigger: { every: "day", kind: "schedule" } })
          .where(eq(automations.id, made.id));

        return { call: calling };
      });

      await call;

      assert.equal(await runCount(made.id), 0);
      assert.equal(await queuedOf(fixture.workspace, made.id), 0);
    });

    test("drops the changes a failed start gives back", async () => {
      const { automation: made } = await watchingIndustry();
      fake.onFact(async () => {
        await updateAutomation(fixture.workspace, { automationId: made.id, trigger: onPeople });
        throw new AgentPlatformError("unavailable", "eve is down");
      });

      await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "7")]);

      const [failed] = await runsOf(made.id);
      assert.ok(failed?.deletedAt, "the start failed");
      assert.equal(failed.automationClaim, null, "so the row can be purged");
      assert.equal(await queuedOf(fixture.workspace, made.id), 0);
    });
  });

  describe("a start whose answer is lost after eve began the run", () => {
    test("leaves the run going with its changes, and a sweep starts no other", async () => {
      const { automation: made } = await watchingIndustry();
      answerIsLost();

      await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "7")]);
      await afterResponse();
      await sweepAutomations(runtime, new Date(), fixture.workspaceId);

      const [run, ...others] = await runsOf(made.id);
      assert.ok(run !== undefined && run.eveSessionId !== null);
      assert.deepEqual([run.status, run.deletedAt, others.length], ["running", null, 0]);
      assert.equal(fake.session(run.eveSessionId).ended, false);

      await settle(run.id);
      const [ended] = await runsOf(made.id);
      assert.equal(ended?.endReason, "endTurn");
      assert.equal(await queuedOf(fixture.workspace, made.id), 0);
    });

    test("ends a run cancelled while it was starting", async () => {
      const { automation: made } = await watchingIndustry();
      answerIsLost(async (agentSessionId) => {
        const starting = await db.query.agentSessions.findFirst({ where: { id: agentSessionId } });
        assert.ok(starting);
        await requestCancel(runtime, starting);
      });

      await queueRecordChanges(runtime, fixture.workspaceId, companies, [updated(industryId, "7")]);

      const [run] = await runsOf(made.id);
      assert.deepEqual([run?.status, run?.endReason], ["ended", "cancelled"]);
    });
  });

  describe("an automation whose maker left", () => {
    const leavers: string[] = [];

    type TriggerInput = Parameters<typeof createAutomation>[1]["trigger"];

    const madeByMember = async (trigger: TriggerInput) => {
      const makerId = await addMember(fixture.workspaceId, "member", "Lee");
      leavers.push(makerId);

      const made = await createAutomation(
        sessionWorkspace({ id: makerId, name: "Lee" }, fixture.workspaceId, "member"),
        { mcpServers: [], name: "Lee's watch", prompt: "Tag industries.", trigger },
      );

      return { ...made, makerId };
    };

    const madeByLeaver = async (trigger: TriggerInput) => {
      const made = await madeByMember(trigger);
      await db.delete(members).where(eq(members.userId, made.makerId));

      return made;
    };

    const recordsTrigger: TriggerInput = {
      fields: [],
      kind: "records",
      object: "companies",
      on: ["created"],
    };

    after(async () => {
      await db.delete(users).where(inArray(users.id, leavers));
    });

    test("reads maker_left at once, and its first change pauses it with nothing kept", async () => {
      const { automation: made } = await madeByLeaver(recordsTrigger);
      assert.equal(await standingOf(made.id), "maker_left");

      await queueRecordChanges(runtime, fixture.workspaceId, companies, [
        { body: { changes: [], kind: "record_created" }, recordId: "9" },
      ]);

      assert.equal(await runCount(made.id), 0);
      const { automation: seen } = await getAutomation(fixture.workspace, made.id);
      assert.equal(seen.status, "maker_left");
      assert.equal(seen.queued, 0);
      const row = await db.query.automations.findFirst({ where: { id: made.id } });
      assert.ok(row?.pausedAt);
    });

    test("removing its maker pauses it; a resume is refused, even an admin's; rejoining reads paused", async () => {
      const { automation: made, makerId } = await madeByMember(recordsTrigger);

      await removeMember(fixture.workspace, `${makerId}@example.com`, runtime);
      assert.equal(await standingOf(made.id), "maker_left");
      const row = await db.query.automations.findFirst({ where: { id: made.id } });
      assert.ok(row?.pausedAt);

      await assert.rejects(resumeAutomation(fixture.workspace, made.id), hasCode("CONFLICT"));
      await db.insert(members).values({
        createdAt: new Date(),
        id: randomUUID(),
        role: "member",
        userId: makerId,
        workspaceId: fixture.workspaceId,
      });
      assert.equal(await standingOf(made.id), "paused");
    });

    test("an account gone for good reads maker_left, and a drain empties its queue", async () => {
      const { automation: made } = await watchingIndustry();
      await db
        .update(automations)
        .set({
          queue: [{ fieldIds: [], change: "updated", kind: "record", recordId: "1" }],
          userId: null,
        })
        .where(eq(automations.id, made.id));

      assert.equal(await standingOf(made.id), "maker_left");
      await sweepAutomations(runtime, new Date(), fixture.workspaceId);
      assert.equal(await runCount(made.id), 0);
      assert.equal(await queuedOf(fixture.workspace, made.id), 0);
    });

    test("its webhook answers 409 and keeps nothing", async () => {
      const { automation: made, hookSecret } = await madeByLeaver({ kind: "webhook" });
      assert.ok(hookSecret !== null && hookSecret !== "");

      assert.equal(await receiveHook(runtime, made.id, hookSecret, "{}"), "maker_left");

      const answered = await serveAutomationHook(
        new Request(`http://localhost/api/hooks/automations/${made.id}`, {
          body: "{}",
          headers: { authorization: `Bearer ${hookSecret}` },
          method: "POST",
        }),
        made.id,
      );

      assert.equal(answered.status, 409);
      assert.equal(await queuedOf(fixture.workspace, made.id), 0);
    });
  });

  test("a run starts without its object when the object is gone", async () => {
    const { automation: made } = await watchingIndustry();
    await db
      .update(automations)
      .set({
        trigger: {
          fieldIds: [],
          kind: "records",
          objectId: "00000000-0000-4000-8000-000000000000",
          on: ["updated"],
        },
      })
      .where(eq(automations.id, made.id));

    await db
      .update(automations)
      .set({ queue: [{ fieldIds: [], change: "updated", kind: "record", recordId: "1" }] })
      .where(eq(automations.id, made.id));

    await sweepAutomations(runtime, new Date(), fixture.workspaceId);
    const [run] = await runsOf(made.id);
    assert.ok(
      run !== undefined &&
        run.eveSessionId !== undefined &&
        run.eveSessionId !== null &&
        run.eveSessionId !== "",
    );
    assert.equal(run.objectId, null);
    assert.match(fake.session(run.eveSessionId).sent[0]?.text ?? "", /deleted since/u);
  });

  test("a start that never lands gives its claimed changes back once, when the cron retires it", async () => {
    const { automation: made } = await watchingIndustry();

    const claimed = {
      fieldIds: [],
      change: "updated" as const,
      kind: "record" as const,
      recordId: "7",
    };

    const [stranded] = await db
      .insert(agentSessions)
      .values({
        automationClaim: { changes: [claimed], overflow: 2, trigger: await triggerNow(made.id) },
        automationId: made.id,
        budgetCents: 100,
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
        kind: "automation",
        scope: "write",
        title: "Stranded",
        workspaceId: fixture.workspaceId,
        userId: fixture.userId,
      })
      .returning();

    await runAgentCron(null, { workspaceId: fixture.workspaceId });
    assert.equal(await queuedOf(fixture.workspace, made.id), 3);
    const retired = await db.query.agentSessions.findFirst({ where: { id: stranded?.id } });
    assert.equal(retired?.automationClaim, null);
    await runAgentCron(null, { workspaceId: fixture.workspaceId });
    assert.equal(await queuedOf(fixture.workspace, made.id), 3);
  });

  test("a hook that moves a run before its start does drops the claim, so the run can be purged", async () => {
    const { automation: made } = await watchingIndustry();

    const [starting] = await db
      .insert(agentSessions)
      .values({
        automationClaim: {
          changes: [{ fieldIds: [], change: "updated", kind: "record", recordId: "7" }],
          overflow: 0,
          trigger: await triggerNow(made.id),
        },
        automationId: made.id,
        budgetCents: 100,
        kind: "automation",
        scope: "write",
        title: "Raced",
        workspaceId: fixture.workspaceId,
        userId: fixture.userId,
      })
      .returning();

    assert.ok(starting);

    await applyEveTransition(runtime, starting, "sess-raced", { kind: "turnStarted" });
    const started = await markStarted(runtime, starting, "sess-raced");
    assert.deepEqual([started.status, started.automationClaim], ["running", null]);
    await assert.rejects(
      db
        .update(agentSessions)
        .set({ automationClaim: { changes: [], overflow: 0, trigger: { kind: "webhook" } } })
        .where(eq(agentSessions.id, starting.id)),
      violatesCheck(checkNameOf(agentSessions, "claim")),
    );

    await db
      .update(agentSessions)
      .set({ deletedAt: new Date() })
      .where(eq(agentSessions.id, starting.id));
    await purgeAgentSession(runtime.platform, started);
    assert.equal(await db.query.agentSessions.findFirst({ where: { id: starting.id } }), undefined);
    assert.equal(await queuedOf(fixture.workspace, made.id), 0);
  });

  test("overlapping sweeps tick a schedule once a period", async () => {
    const { automation: made } = await createAutomation(fixture.workspace, {
      mcpServers: [],
      name: "Daily",
      prompt: "Summarize.",
      trigger: { every: "day", kind: "schedule" },
    });

    const now = new Date();

    await Promise.all([
      sweepAutomations(null, now, fixture.workspaceId),
      sweepAutomations(null, now, fixture.workspaceId),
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
