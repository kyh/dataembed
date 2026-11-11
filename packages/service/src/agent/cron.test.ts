import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, pendingApproval } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { createAgentSession } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { runAgentCron, serveAgentCron, STRANDED_START_MS } from "./cron";
import { startJob } from "./jobs";
import { retireSession } from "./retire";
import type { AgentRuntime } from "./runtime";

const CRON_SECRET = "cron-test-secret";

const cronRequest = (authorization?: string) =>
  new Request("http://localhost/api/cron/agent", {
    headers: authorization === undefined ? {} : { authorization },
  });

const rowOf = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  return row ?? null;
};

describe("agent cron bearer", () => {
  test("the route refuses a call without it, and every call while CRON_SECRET is unset", async () => {
    for (const authorization of ["Bearer nope", `Bearer ${CRON_SECRET}x`, undefined]) {
      const refused = await serveAgentCron(cronRequest(authorization), {
        cronSecret: CRON_SECRET,
        runtime: null,
      });
      assert.equal(refused.status, 401, authorization);
      assert.deepEqual(await refused.json(), {
        code: "UNAUTHORIZED",
        defined: false,
        message: "Only the scheduled job may call this.",
      });
    }
    const unset = await serveAgentCron(cronRequest("Bearer "), { runtime: null });
    assert.equal(unset.status, 401);
  });
});

describe("agent cron", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let rotations: string[] = [];
  let runtime: AgentRuntime;

  const startedJob = async () => {
    const job = await startJob(runtime, fixture.workspace, {
      kind: "import",
      task: "Find companies",
      title: "Import",
    });
    const row = await rowOf(job.id);
    assert.ok(row?.anthropicSessionId && row.vaultId);
    return { id: job.id, sessionId: row.anthropicSessionId, vaultId: row.vaultId };
  };

  const run = () => runAgentCron(runtime, { organizationId: fixture.organizationId });

  before(async () => {
    fixture = await createTestWorkspace("Cass");
    fake = createFakeAgentPlatform();
  });

  beforeEach(() => {
    fake.respond(() => []);
    rotations = [];
    runtime = {
      background: () => {
        // Nothing runs after a response here: the cron retries what one would have done.
      },
      platform: {
        ...fake,
        updateCredential: (vaultId, credentialId, token) => {
          rotations.push(vaultId);
          return fake.updateCredential(vaultId, credentialId, token);
        },
      },
    };
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("the route answers what a run did", async () => {
    const response = await serveAgentCron(cronRequest(`Bearer ${CRON_SECRET}`), {
      cronSecret: CRON_SECRET,
      runtime: null,
    });
    assert.equal(response.status, 200);
    const summary = z.object({ synced: z.number() }).parse(await response.json());
    assert.equal(summary.synced, 0);
  });

  test("syncs a job at work, rotating its token even at rest on a workflow run, and ends one whose turn ended, then releases it", async () => {
    const working = await startedJob();
    const waiting = await startedJob();
    const done = await startedJob();
    fake.emit(working.sessionId, [{ kind: "status", status: "running" }]);
    fake.emit(waiting.sessionId, [
      { kind: "workflowRunCreated", name: "fill", runId: "wfr_1" },
      { kind: "idle", stopReason: { kind: "endTurn" } },
    ]);
    fake.emit(done.sessionId, [{ kind: "idle", stopReason: { kind: "endTurn" } }]);
    const summary = await run();
    assert.ok(summary.synced >= 3);
    assert.ok(rotations.includes(working.vaultId), "a working session gets a fresh token");
    assert.ok(rotations.includes(waiting.vaultId), "so does one waiting on its workflow run");
    const unreleased = await rowOf(done.id);
    assert.equal(unreleased?.status, "ended");
    await run();
    const ended = await rowOf(done.id);
    assert.deepEqual(
      [ended?.status, ended?.anthropicSessionId, ended?.vaultId],
      ["ended", null, null],
    );
    assert.equal(await fake.getSession(done.sessionId), null);
  });

  test("retires a start that died with its process, then deletes it", async () => {
    const id = await createAgentSession(fixture.organizationId, fixture.userId, "fill");
    await db
      .update(agentSession)
      .set({ createdAt: new Date(Date.now() - STRANDED_START_MS - 60_000) })
      .where(eq(agentSession.id, id));
    const fresh = await createAgentSession(fixture.organizationId, fixture.userId, "fill");
    const summary = await run();
    assert.ok(summary.retired >= 1);
    assert.equal(await rowOf(id), null);
    const kept = await rowOf(fresh);
    assert.equal(kept?.deletedAt, null, "a start still in time is left to its call");
  });

  test("retries a retired session's delete that didn't happen", async () => {
    const job = await startedJob();
    await retireSession(null, job.id);
    assert.ok(await rowOf(job.id), "with AI off, the tombstone waits");
    const summary = await run();
    assert.ok(summary.purged >= 1);
    assert.equal(await rowOf(job.id), null);
    assert.equal(await fake.getSession(job.sessionId), null);
    assert.throws(() => fake.credentials(job.vaultId), { name: "AgentPlatformError" });
  });

  test("stores approvals past their expiry as expired, and nothing else", async () => {
    const approval = (expiresAt: Date) => ({
      expiresAt,
      id: randomUUID(),
      input: "sealed",
      inputHash: "hash",
      organizationId: fixture.organizationId,
      procedure: "objects.delete",
      requesterId: fixture.userId,
      requesterKind: "agent" as const,
      requesterLabel: "Copilot",
      summary: "Delete an object",
    });
    const stale = approval(new Date(Date.now() - 1000));
    const open = approval(new Date(Date.now() + 60_000));
    await db.insert(pendingApproval).values([stale, open]);
    const summary = await runAgentCron(null, { organizationId: fixture.organizationId });
    assert.equal(summary.expired, 1);
    const rows = await db.query.pendingApproval.findMany({
      where: { organizationId: fixture.organizationId },
    });
    const statusOf = new Map(rows.map((row) => [row.id, row.status]));
    assert.deepEqual([statusOf.get(stale.id), statusOf.get(open.id)], ["expired", "pending"]);
  });
});
