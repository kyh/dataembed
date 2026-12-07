import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { users, workspaces } from "@repo/db/drizzle-schema-auth";

import { getAuth } from "../auth/auth.ts";
import { startJob } from "../job/jobs.ts";
import { leaveWorkspace, removeMember } from "../member/members.ts";
import { agentSessionRow, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { deleteWorkspace } from "../workspace/workspaces.ts";
import { runAgentCron } from "./cron.ts";
import { AgentPlatformError } from "./platform.ts";
import type { AgentRuntime } from "./runtime.ts";
import { agentSessionPrincipal } from "./session-principal.ts";

const workspaceExists = async (workspaceId: string) =>
  (await db.$count(workspaces, eq(workspaces.id, workspaceId))) > 0;

interface StartedJob {
  eveSessionId: string;
  id: string;
  workspaceId: string;
  userId: string;
}

const isRefused = async (job: StartedJob) => {
  const acting = await agentSessionPrincipal(job.id, job.workspaceId, job.userId);

  return !acting.ok;
};

describe("retiring agent sessions", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;
  const people: string[] = [];

  const jobOf = async (workspaceId: string, userId: string, role: "member" | "owner") => {
    const workspace = sessionWorkspace({ id: userId, name: "Someone" }, workspaceId, role);

    const job = await startJob(runtime, workspace, {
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

    return { eveSessionId: row.eveSessionId, id: job.id, userId, workspaceId };
  };

  const isGone = async (job: StartedJob) =>
    (await agentSessionRow(job.id)) === null && fake.session(job.eveSessionId).ended;

  const memberNamed = async (name: string) => {
    const id = await addMember(fixture.workspaceId, "member", name);
    people.push(id);

    return id;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rhea");
  });

  beforeEach(() => {
    ({ afterResponse, platform: fake, runtime } = fakeEveRuntime());
    fake.respond(() => []);
  });

  after(async () => {
    await fixture.remove();
    await Promise.all(people.map((id) => db.delete(users).where(eq(users.id, id))));
    await closeTestPools();
  });

  test("a removed member's sessions are refused at once and deleted after the response; others stay", async () => {
    const removedId = await memberNamed("Rob");
    const removed = await jobOf(fixture.workspaceId, removedId, "member");
    const owners = await jobOf(fixture.workspaceId, fixture.userId, "owner");
    await removeMember(fixture.workspace, `${removedId}@example.com`, runtime);
    assert.ok(await isRefused(removed), "its tools are refused once the removal commits");
    const tombstoned = await agentSessionRow(removed.id);
    assert.ok(tombstoned?.deletedAt);
    await afterResponse();
    assert.ok(await isGone(removed));
    const kept = await agentSessionRow(owners.id);
    assert.equal(kept?.deletedAt, null);
  });

  test("leaving retires the leaver's sessions", async () => {
    const leaverId = await memberNamed("Lee");
    const leaving = await jobOf(fixture.workspaceId, leaverId, "member");

    const leaver = sessionWorkspace({ id: leaverId, name: "Lee" }, fixture.workspaceId, "member");

    await leaveWorkspace(leaver, runtime);
    await afterResponse();
    assert.ok(await isGone(leaving));
  });

  test("closing an account retires the person's sessions, and the agent cron ends them as that person", async () => {
    const closingId = await memberNamed("Cal");
    const closing = await jobOf(fixture.workspaceId, closingId, "member");
    const { internalAdapter } = await getAuth().$context;
    await internalAdapter.deleteUser(closingId);
    assert.ok(await isRefused(closing), "its tools are refused once the account is gone");
    const tombstoned = await agentSessionRow(closing.id);
    assert.ok(tombstoned?.deletedAt, "tombstoned, for its platform half to be deleted");
    assert.equal(tombstoned.userId, closingId, "whom its platform half is ended as");
    const endedAs = new Map<string, string>();

    const sweeping: AgentRuntime = {
      ...runtime,
      platform: {
        ...fake,
        end: async (caller, eveSessionId) => {
          endedAs.set(eveSessionId, caller.userId);

          return await fake.end(caller, eveSessionId);
        },
      },
    };

    await runAgentCron(sweeping, { workspaceId: fixture.workspaceId });
    assert.ok(await isGone(closing), "the cron purged it once the account was gone");
    assert.equal(endedAs.get(closing.eveSessionId), closingId);
  });

  test("a deleted workspace's sessions are deleted on the platform before its rows go", async () => {
    const doomed = await createTestWorkspace("Dot");

    try {
      const job = await jobOf(doomed.workspaceId, doomed.userId, "owner");
      await deleteWorkspace(doomed.workspace, "Dot's workspace", runtime);
      assert.ok(await isGone(job), "gone before the delete answers");
      assert.equal(await workspaceExists(doomed.workspaceId), false);
    } finally {
      await doomed.remove();
    }
  });

  test("a workspace whose sessions the platform didn't delete stays, its sessions refused, until a retry", async () => {
    const kept = await createTestWorkspace("Kit");

    try {
      const job = await jobOf(kept.workspaceId, kept.userId, "owner");

      const failing: AgentRuntime = {
        ...runtime,
        platform: {
          ...fake,
          end: async () => await Promise.reject(new AgentPlatformError("unavailable", "timed out")),
        },
      };

      await assert.rejects(
        deleteWorkspace(kept.workspace, "Kit's workspace", failing),
        hasCode("SERVICE_UNAVAILABLE"),
      );
      assert.equal(await workspaceExists(kept.workspaceId), true);
      assert.ok(await isRefused(job), "its sessions were retired");
      const tombstoned = await agentSessionRow(job.id);
      assert.ok(tombstoned?.deletedAt, "its tombstone stays for the retry");
      await deleteWorkspace(kept.workspace, "Kit's workspace", runtime);
      assert.ok(await isGone(job));
      assert.equal(await workspaceExists(kept.workspaceId), false);
    } finally {
      await kept.remove();
    }
  });

  test("a workspace deleted while a start makes its eve session leaves no session behind", async () => {
    const doomed = await createTestWorkspace("Vic");

    try {
      const sessions: string[] = [];

      const racing: AgentRuntime = {
        ...runtime,
        platform: {
          ...fake,
          createEveSession: async (caller, message) => {
            await deleteWorkspace(doomed.workspace, "Vic's workspace", runtime);
            const session = await fake.createEveSession(caller, message);
            sessions.push(session.eveSessionId);

            return session;
          },
        },
      };

      const owner = sessionWorkspace(
        { id: doomed.userId, name: "Vic" },
        doomed.workspaceId,
        "owner",
      );

      await assert.rejects(
        startJob(racing, owner, {
          kind: "find_records",
          message: "Find companies",
          title: "Find companies",
        }),
        hasCode("CONFLICT"),
      );
      assert.equal(await workspaceExists(doomed.workspaceId), false);
      const [session, ...more] = sessions;
      assert.ok(session !== undefined && more.length === 0, "one eve session was made");
      assert.equal(fake.session(session).ended, true, "and ended");
    } finally {
      await doomed.remove();
    }
  });

  test("with AI off here a workspace is deleted all the same", async () => {
    const doomed = await createTestWorkspace("Ida");

    try {
      await jobOf(doomed.workspaceId, doomed.userId, "owner");
      await deleteWorkspace(doomed.workspace, "Ida's workspace", null);
      assert.equal(await workspaceExists(doomed.workspaceId), false);
    } finally {
      await doomed.remove();
    }
  });
});
