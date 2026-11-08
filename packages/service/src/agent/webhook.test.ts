import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";

import { dbSuiteSkip } from "../testing/db-suite";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { startJob } from "./jobs";
import type { AgentSessionChange, AgentWebhookEvent } from "./platform";
import { retireSession } from "./retire";
import type { AgentRuntime } from "./runtime";
import { serveAgentWebhook } from "./webhook";

/**
 * The agent session webhook on the fake platform: only verified deliveries are read, a delivery
 * syncs the session it names whatever it says (so a repeat changes nothing), a run starting
 * rotates the token, and a deleted session's tombstoned row goes.
 */

const SIGNING_KEY = "whsec_test";

const sessionEvent = (sessionId: string, change: AgentSessionChange): AgentWebhookEvent => ({
  change,
  createdAt: new Date().toISOString(),
  id: `wevt_${randomUUID()}`,
  kind: "session",
  sessionId,
});

const rowOf = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  return row ?? null;
};

describe("agent webhook", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let background: (() => Promise<void>)[] = [];
  let runtime: AgentRuntime;

  const afterResponse = async () => {
    const tasks = background;
    background = [];
    await Promise.all(tasks.map((task) => task()));
  };

  /** Posts `event` to the webhook as the platform would, signed with `key`. */
  const deliver = (event: AgentWebhookEvent, key = SIGNING_KEY) => {
    const { body, headers } = fake.signWebhook(event, key);
    return serveAgentWebhook(
      new Request("http://localhost/api/agent/webhook", { body, headers, method: "POST" }),
      { runtime, signingKey: SIGNING_KEY },
    );
  };

  /** The status the webhook answers `event` with. */
  const statusOf = async (event: AgentWebhookEvent) => {
    const response = await deliver(event);
    return response.status;
  };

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

  before(async () => {
    fixture = await createTestWorkspace("Wes");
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
    await closeTestPools();
  });

  test("refuses every delivery without a signing key, and one that doesn't verify", async () => {
    const { sessionId } = await startedJob();
    const { body, headers } = fake.signWebhook(sessionEvent(sessionId, "idled"), SIGNING_KEY);
    const request = () =>
      new Request("http://localhost/api/agent/webhook", { body, headers, method: "POST" });
    const unset = await serveAgentWebhook(request(), { runtime });
    assert.equal(unset.status, 401);
    const forged = await deliver(sessionEvent(sessionId, "idled"), "whsec_other");
    assert.equal(forged.status, 401);
    const off = await serveAgentWebhook(request(), { runtime: null, signingKey: SIGNING_KEY });
    assert.equal(off.status, 503);
  });

  test("answers 204 for what isn't ours: another event, an unknown session", async () => {
    const other = await deliver({
      createdAt: new Date().toISOString(),
      id: "wevt_vault",
      kind: "other",
      type: "vault.created",
    });
    assert.equal(other.status, 204);
    const unknown = await deliver(sessionEvent("sesn_unknown", "idled"));
    assert.equal(unknown.status, 204);
  });

  test("an idle job ends at the end of its turn, once, whatever the deliveries say", async () => {
    const job = await startedJob();
    fake.emit(job.sessionId, [
      { costCents: 42, kind: "usage" },
      { kind: "idle", stopReason: { kind: "endTurn" } },
    ]);
    const event = sessionEvent(job.sessionId, "updated");
    assert.equal(await statusOf(event), 204);
    const ended = await rowOf(job.id);
    assert.deepEqual(
      [ended?.status, ended?.stopReason, ended?.costCents],
      ["ended", "endTurn", 42],
    );
    assert.equal(await statusOf(event), 204);
    const again = await rowOf(job.id);
    assert.deepEqual(again?.endedAt, ended?.endedAt, "a repeat changes nothing");
    await afterResponse();
    assert.equal(await fake.getSession(job.sessionId), null, "its session is released");
  });

  test("a run starting rotates the session's token; another change doesn't", async () => {
    const job = await startedJob();
    const rotated: string[] = [];
    runtime = {
      ...runtime,
      platform: {
        ...fake,
        updateCredential: (vaultId, credentialId, token) => {
          rotated.push(vaultId);
          return fake.updateCredential(vaultId, credentialId, token);
        },
      },
    };
    fake.emit(job.sessionId, [{ kind: "status", status: "running" }]);
    assert.equal(await statusOf(sessionEvent(job.sessionId, "updated")), 204);
    assert.deepEqual(rotated, []);
    assert.equal(await statusOf(sessionEvent(job.sessionId, "runStarted")), 204);
    assert.deepEqual(rotated, [job.vaultId]);
    const row = await rowOf(job.id);
    assert.equal(row?.status, "running");
  });

  test("a deleted session's retired row goes; a live job's ends as gone", async () => {
    const retired = await startedJob();
    await retireSession(null, retired.id);
    await fake.deleteSession(retired.sessionId);
    assert.equal(await statusOf(sessionEvent(retired.sessionId, "deleted")), 204);
    assert.equal(await rowOf(retired.id), null);
    assert.throws(() => fake.credentials(retired.vaultId), { name: "AgentPlatformError" });

    const live = await startedJob();
    await fake.deleteSession(live.sessionId);
    assert.equal(await statusOf(sessionEvent(live.sessionId, "deleted")), 204);
    const gone = await rowOf(live.id);
    assert.deepEqual([gone?.status, gone?.stopReason], ["failed", "gone"]);
  });

  test("a failure while handling asks for a retry", async () => {
    const job = await startedJob();
    runtime = {
      ...runtime,
      platform: { ...fake, getSession: () => Promise.reject(new Error("boom")) },
    };
    const response = await deliver(sessionEvent(job.sessionId, "idled"));
    assert.equal(response.status, 500);
  });
});
