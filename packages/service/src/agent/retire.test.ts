import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { getAuth } from "../auth/auth";
import { deleteWorkspace, leaveWorkspace, removeMember } from "../crm/team";
import { agentSessionRow, fakeEveRuntime } from "../testing/agent-sessions";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { sessionWorkspace } from "../workspace/workspace-context";
import { startJob } from "./jobs";
import { AgentPlatformError } from "./platform";
import type { AgentRuntime } from "./runtime";
import { agentSessionPrincipal } from "./session-principal";

const workspaceExists = async (organizationId: string) =>
  (await db.$count(organization, eq(organization.id, organizationId))) > 0;

interface StartedJob {
  eveSessionId: string;
  id: string;
  organizationId: string;
  userId: string;
}

const isRefused = async (job: StartedJob) => {
  const acting = await agentSessionPrincipal(job.id, job.organizationId, job.userId);
  return !acting.ok;
};

describe("retiring agent sessions", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let runtime: AgentRuntime;
  let afterResponse: () => Promise<void>;
  const people: string[] = [];

  const jobOf = async (
    organizationId: string,
    userId: string,
    role: "member" | "owner",
  ): Promise<StartedJob> => {
    const workspace = sessionWorkspace({ id: userId, name: "Someone" }, organizationId, role);
    const job = await startJob(runtime, workspace, {
      kind: "import",
      task: "Find companies",
      title: "Import",
    });
    const row = await agentSessionRow(job.id);
    assert.ok(row?.eveSessionId);
    return { eveSessionId: row.eveSessionId, id: job.id, organizationId, userId };
  };

  const isGone = async (job: StartedJob) =>
    (await agentSessionRow(job.id)) === null && fake.session(job.eveSessionId).ended;

  const memberNamed = async (name: string) => {
    const id = await addMember(fixture.organizationId, "member", name);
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
    await Promise.all(people.map((id) => db.delete(user).where(eq(user.id, id))));
    await closeTestPools();
  });

  test("a removed member's sessions are refused at once and deleted after the response; others stay", async () => {
    const removedId = await memberNamed("Rob");
    const removed = await jobOf(fixture.organizationId, removedId, "member");
    const owners = await jobOf(fixture.organizationId, fixture.userId, "owner");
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
    const leaving = await jobOf(fixture.organizationId, leaverId, "member");
    const leaver = sessionWorkspace(
      { id: leaverId, name: "Lee" },
      fixture.organizationId,
      "member",
    );
    await leaveWorkspace(leaver, runtime);
    await afterResponse();
    assert.ok(await isGone(leaving));
  });

  test("closing an account retires the person's sessions", async () => {
    const closingId = await memberNamed("Cal");
    const closing = await jobOf(fixture.organizationId, closingId, "member");
    const { internalAdapter } = await getAuth().$context;
    await internalAdapter.deleteUser(closingId);
    assert.ok(await isRefused(closing), "its tools are refused once the account is gone");
    const tombstoned = await agentSessionRow(closing.id);
    assert.ok(tombstoned?.deletedAt, "tombstoned, for its platform half to be deleted");
    assert.equal(tombstoned.userId, null);
  });

  test("a deleted workspace's sessions are deleted on the platform before its rows go", async () => {
    const doomed = await createTestWorkspace("Dot");
    try {
      const job = await jobOf(doomed.organizationId, doomed.userId, "owner");
      await deleteWorkspace(doomed.workspace, "Dot's workspace", runtime);
      assert.ok(await isGone(job), "gone before the delete answers");
      assert.equal(await workspaceExists(doomed.organizationId), false);
    } finally {
      await doomed.remove();
    }
  });

  test("a workspace whose sessions the platform didn't delete stays, its sessions refused, until a retry", async () => {
    const kept = await createTestWorkspace("Kit");
    try {
      const job = await jobOf(kept.organizationId, kept.userId, "owner");
      const failing: AgentRuntime = {
        ...runtime,
        platform: {
          ...fake,
          end: () => Promise.reject(new AgentPlatformError("unavailable", "timed out")),
        },
      };
      await assert.rejects(
        deleteWorkspace(kept.workspace, "Kit's workspace", failing),
        hasCode("SERVICE_UNAVAILABLE"),
      );
      assert.equal(await workspaceExists(kept.organizationId), true);
      assert.ok(await isRefused(job), "its sessions were retired");
      const tombstoned = await agentSessionRow(job.id);
      assert.ok(tombstoned?.deletedAt, "its tombstone stays for the retry");
      await deleteWorkspace(kept.workspace, "Kit's workspace", runtime);
      assert.ok(await isGone(job));
      assert.equal(await workspaceExists(kept.organizationId), false);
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
          createSession: async (caller, message) => {
            await deleteWorkspace(doomed.workspace, "Vic's workspace", runtime);
            const session = await fake.createSession(caller, message);
            sessions.push(session.sessionId);
            return session;
          },
        },
      };
      const owner = sessionWorkspace(
        { id: doomed.userId, name: "Vic" },
        doomed.organizationId,
        "owner",
      );
      await assert.rejects(
        startJob(racing, owner, { kind: "import", task: "Find companies", title: "Import" }),
        hasCode("CONFLICT"),
      );
      assert.equal(await workspaceExists(doomed.organizationId), false);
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
      await jobOf(doomed.organizationId, doomed.userId, "owner");
      await deleteWorkspace(doomed.workspace, "Ida's workspace", null);
      assert.equal(await workspaceExists(doomed.organizationId), false);
    } finally {
      await doomed.remove();
    }
  });
});
