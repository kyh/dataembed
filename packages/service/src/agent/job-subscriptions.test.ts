import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import type { Fact } from "eve/events";

import { startJob } from "../job/jobs.ts";
import { createAgentSession, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import { eveAuthOf } from "../testing/fake-agent-platform.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace.fixture.ts";
import { mintEveToken } from "./eve-token.ts";
import { isJobEndedNotice } from "./job-events.ts";
import { endedJobNotice, endedJobOf, watchJob } from "./job-subscriptions.ts";
import type { AgentRuntime } from "./runtime.ts";

const completed = [
  { data: { outcome: "completed", turnId: "turn_job" }, type: "turn.settled" },
] satisfies Fact[];

const announcement = async (token: string) =>
  await endedJobOf(
    new Request("https://dataembed.test/eve/v1/jobs/ended", {
      headers: { authorization: `Bearer ${token}` },
      method: "POST",
    }),
  );

const copilotOf = async (workspace: TestWorkspace) =>
  eveAuthOf({
    agentSessionId: await createAgentSession(workspace.workspaceId, workspace.userId),
    eveSessionNumber: 1,
    userId: workspace.userId,
    workspaceId: workspace.workspaceId,
  });

describe("subscribing to a job's end", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let other: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;

  const jobCaller = (jobId: string) => ({
    agentSessionId: jobId,
    eveSessionId: null,
    eveSessionNumber: 1,
    userId: fixture.userId,
    workspaceId: fixture.workspaceId,
  });

  const started = async () =>
    await startJob(runtime, fixture.workspace, {
      kind: "fill",
      message: "Fill the industry of each company.",
      objectId: "companies",
      title: "Fill industry",
      total: 4,
    });

  const end = async (jobId: string) => {
    const row = await db.query.agentSessions.findFirst({ where: { id: jobId } });
    assert.ok(row?.eveSessionId !== undefined && row.eveSessionId !== null, "the job runs");
    await fake.record(row.eveSessionId, completed);
  };

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    other = await createTestWorkspace("Ot");
    await connectSalesSample(fixture.workspaceId);
  });

  beforeEach(() => {
    ({ platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
  });

  after(async () => {
    await fixture.remove();
    await other.remove();
    await closeTestPools();
  });

  test("a session may watch a running job of its workspace, and hears it once it ends", async () => {
    const copilot = await copilotOf(fixture);
    const job = await started();
    await watchJob(copilot, job.id);
    assert.equal(await endedJobNotice(copilot, job.id), null);

    await end(job.id);
    const notice = await endedJobNotice(copilot, job.id);
    assert.ok(notice !== null && isJobEndedNotice(notice));
    assert.match(notice, /"status":"done"/u);
    await assert.rejects(watchJob(copilot, job.id), /already ended \(done\)/u);
  });

  test("another workspace's session can't watch the job, nor hear it", async () => {
    const outsider = await copilotOf(other);
    const job = await started();
    await assert.rejects(watchJob(outsider, job.id), /no such job/u);

    await end(job.id);
    assert.equal(await endedJobNotice(outsider, job.id), null);
  });

  test("only main's token for a job that finished announces it", async () => {
    const job = await started();
    const token = await mintEveToken(jobCaller(job.id));
    assert.equal(await announcement(token), null);

    await end(job.id);
    assert.equal(await announcement(token), job.id);
    assert.equal(await announcement("not-a-token"), null);

    const thread = await createAgentSession(fixture.workspaceId, fixture.userId);
    assert.equal(await announcement(await mintEveToken(jobCaller(thread))), null);
  });
});
