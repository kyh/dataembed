import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { ACTIVITY_VALUES_KEPT_DAYS } from "@repo/contract/activity/activity-schema";
import { and, eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, approvals, threadEvents } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { sealSecret } from "../crypto/secret-box.ts";
import { startJob } from "../job/jobs.ts";
import { agentSessionRow, createAgentSession, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { replyLines } from "../testing/fake-agent-platform.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { archiveThreadEvents } from "../thread/thread-archive.ts";
import { JOB_SILENT_MS, runAgentCron, serveAgentCron, STRANDED_START_MS } from "./cron.ts";
import { retireAgentSessions } from "./retire.ts";
import type { AgentRuntime } from "./runtime.ts";

const CRON_SECRET = "cron-test-secret";
const DAY_MS = 24 * 60 * 60 * 1000;

const said = (line: number, text: string) => ({
  at: { index: 0, line, session: 1 },
  event: { id: `1:part_${line}`, kind: "message" as const, role: "agent" as const, text },
});

const summarySchema = z.object({
  failed: z.number(),
  pruned: z.number(),
  prunedApprovals: z.number(),
  purged: z.number(),
  reconciled: z.number(),
  released: z.number(),
  retired: z.number(),
});

describe("agent cron", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;

  const startedJob = async () => {
    const job = await startJob(runtime, fixture.workspace, {
      kind: "find_records",
      message: "Find companies",
      title: "Find companies",
    });

    const row = await agentSessionRow(job.id);
    assert.ok(
      row !== null &&
        row.eveSessionId !== undefined &&
        row.eveSessionId !== null &&
        row.eveSessionId !== "",
    );

    return { eveSessionId: row.eveSessionId, id: job.id };
  };

  const run = async () => await runAgentCron(runtime, { workspaceId: fixture.workspaceId });

  before(async () => {
    fixture = await createTestWorkspace("Cass");
  });

  beforeEach(() => {
    ({ platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the route answers what a run did", async () => {
    const response = await serveAgentCron(
      new Request("http://localhost/api/cron/agent-sweep", {
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
      { cronSecret: CRON_SECRET, runtime: null },
    );

    assert.equal(response.status, 200);
    const summary = summarySchema.parse(await response.json());
    assert.deepEqual([summary.purged, summary.released], [0, 0]);
  });

  test("ends the eve session of a job whose turn ended, and leaves one at work", async () => {
    fake.respond((_message, turnId) => replyLines("Imported 3 companies.", turnId));
    const done = await startedJob();
    fake.respond(() => []);
    const working = await startedJob();
    const unreleased = await agentSessionRow(done.id);
    assert.deepEqual([unreleased?.status, unreleased?.eveSessionId], ["ended", done.eveSessionId]);
    const summary = await run();
    assert.ok(summary.released >= 1);
    const released = await agentSessionRow(done.id);
    assert.deepEqual([released?.status, released?.eveSessionId], ["ended", null]);
    assert.equal(fake.session(done.eveSessionId).ended, true);
    const atWork = await agentSessionRow(working.id);
    assert.equal(atWork?.eveSessionId, working.eveSessionId);
    assert.equal(fake.session(working.eveSessionId).ended, false);
  });

  test("finishes a job whose hook lost its ending, as its eve session recorded it, and leaves one still at work", async () => {
    const [settled, expired, working] = [
      await startedJob(),
      await startedJob(),
      await startedJob(),
    ];

    fake.onFact(async () => {
      await Promise.resolve();
    });
    await fake.record(settled.eveSessionId, [
      { data: { outcome: "completed", turnId: "turn_lost" }, type: "turn.settled" },
    ]);
    await fake.expire(expired.eveSessionId);
    await db
      .update(agentSessions)
      .set({ updatedAt: new Date(Date.now() - JOB_SILENT_MS - 60_000) })
      .where(inArray(agentSessions.id, [settled.id, expired.id, working.id]));
    const stuck = await agentSessionRow(settled.id);
    assert.equal(stuck?.status, "running", "the lost hook left it at work");

    const summary = await run();
    assert.equal(summary.failed, 0);

    const rows = await Promise.all(
      [settled.id, expired.id, working.id].map(async (id) => await agentSessionRow(id)),
    );

    assert.deepEqual(
      rows.map((row) => [row?.status, row?.endReason]),
      [
        ["ended", "endTurn"],
        ["failed", "gone"],
        ["running", null],
      ],
    );
  });

  test("retires a start that died with its process, then deletes it", async () => {
    const id = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    await db
      .update(agentSessions)
      .set({ createdAt: new Date(Date.now() - STRANDED_START_MS - 60_000) })
      .where(eq(agentSessions.id, id));
    const fresh = await createAgentSession(fixture.workspaceId, fixture.userId, "fill");
    const summary = await run();
    assert.ok(summary.retired >= 1);
    assert.equal(await agentSessionRow(id), null);
    const kept = await agentSessionRow(fresh);
    assert.equal(kept?.deletedAt, null, "a start still in time is left to its call");
  });

  test("retries a retired session's purge that didn't happen", async () => {
    const job = await startedJob();
    await retireAgentSessions(null, { agentSessionId: job.id });
    assert.ok(await agentSessionRow(job.id), "with AI off, the tombstone waits");
    const summary = await run();
    assert.ok(summary.purged >= 1);
    assert.equal(await agentSessionRow(job.id), null);
    assert.equal(fake.session(job.eveSessionId).ended, true);
  });

  test("clears a thread's history once it is older than activity values are kept", async () => {
    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    await archiveThreadEvents({ id: thread, workspaceId: fixture.workspaceId }, [
      said(1, "Long ago"),
      said(2, "Today"),
    ]);
    await db
      .update(threadEvents)
      .set({ createdAt: new Date(Date.now() - 91 * DAY_MS) })
      .where(and(eq(threadEvents.agentSessionId, thread), eq(threadEvents.line, 1)));
    const summary = await runAgentCron(null, { workspaceId: fixture.workspaceId });
    assert.ok(summary.pruned >= 1);
    const left = await db.query.threadEvents.findMany({ where: { agentSessionId: thread } });
    assert.deepEqual(
      left.map((row) => row.line),
      [2],
    );
  });

  test("deletes approvals older than values are kept, all but one still waiting", async () => {
    const old = new Date(Date.now() - (ACTIVITY_VALUES_KEPT_DAYS + 1) * DAY_MS);
    const sealed = await sealSecret("{}", "cron test");

    const approval = (createdAt: Date, expiresAt: Date) => ({
      createdAt,
      expiresAt,
      id: randomUUID(),
      input: sealed,
      inputHash: "hash",
      procedure: "objects.delete",
      requesterKind: "agent_session" as const,
      requesterLabel: "Copilot",
      summary: "Delete an object",
      userId: fixture.userId,
      workspaceId: fixture.workspaceId,
    });

    const lapsedLongAgo = approval(old, new Date(old.getTime() + DAY_MS));
    const lapsedLately = approval(new Date(), new Date(Date.now() - 1000));
    const stillWaiting = approval(old, new Date(Date.now() + 60_000));

    const decided = (createdAt: Date, status: "approved" | "rejected") => ({
      ...approval(createdAt, new Date(createdAt.getTime() + DAY_MS)),
      decidedAt: createdAt,
      status,
    });

    const approvedLongAgo = { ...decided(old, "approved"), result: sealed };
    const rejectedLongAgo = decided(old, "rejected");
    const approvedLately = decided(new Date(), "approved");
    await db
      .insert(approvals)
      .values([
        lapsedLongAgo,
        lapsedLately,
        stillWaiting,
        approvedLongAgo,
        rejectedLongAgo,
        approvedLately,
      ]);
    const summary = await runAgentCron(null, { workspaceId: fixture.workspaceId });
    assert.ok(summary.prunedApprovals >= 3);

    const rows = await db.query.approvals.findMany({
      where: { workspaceId: fixture.workspaceId },
    });

    assert.deepEqual(
      new Set(rows.map((row) => row.id)),
      new Set([lapsedLately.id, stillWaiting.id, approvedLately.id]),
      "a lapsed approval stays stored as pending: it reads as expired by its date",
    );
  });
});
