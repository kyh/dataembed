import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { user } from "@repo/db/drizzle-schema-auth";

import { deleteWorkspace, leaveWorkspace, removeMember } from "../crm/team";
import { dbSuiteSkip } from "../testing/db-suite";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { startJob } from "./jobs";
import type { AgentRuntime } from "./runtime";
import { authenticateAgentToken } from "./session-principal";

/**
 * Sessions retired with the membership or workspace they belong to: a removed or departing
 * member's are refused at once and deleted on the platform after the response; a deleted
 * workspace's are deleted on the platform once its rows are gone.
 */

const rowOf = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  return row ?? null;
};

describe("retiring agent sessions", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let fake: FakeAgentPlatform;
  let background: (() => Promise<void>)[] = [];
  let runtime: AgentRuntime;
  const people: string[] = [];

  const afterResponse = async () => {
    const tasks = background;
    background = [];
    await Promise.all(tasks.map((task) => task()));
  };

  /** A job started by `userId` (a member of `organizationId`), with its platform half. */
  const jobOf = async (organizationId: string, userId: string, role: "member" | "owner") => {
    const workspace = createWorkspaceContext({
      actor: { id: userId, name: "Someone", type: "user" },
      organizationId,
      role,
      userId,
    });
    const job = await startJob(runtime, workspace, {
      kind: "import",
      task: "Find companies",
      title: "Import",
    });
    const row = await rowOf(job.id);
    assert.ok(row?.anthropicSessionId && row.vaultId);
    const [credential] = fake.credentials(row.vaultId);
    assert.ok(credential);
    return {
      id: job.id,
      sessionId: row.anthropicSessionId,
      token: credential.token,
      vaultId: row.vaultId,
    };
  };

  const isGone = async (job: { id: string; sessionId: string; vaultId: string }) => {
    const row = await rowOf(job.id);
    const session = await fake.getSession(job.sessionId);
    const vaultGone = (() => {
      try {
        fake.credentials(job.vaultId);
        return false;
      } catch {
        return true;
      }
    })();
    return row === null && session === null && vaultGone;
  };

  const memberNamed = async (name: string) => {
    const id = await addMember(fixture.organizationId, "member", name);
    people.push(id);
    return id;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rhea");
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
    await Promise.all(people.map((id) => db.delete(user).where(eq(user.id, id))));
    await closeTestPools();
  });

  test("a removed member's sessions are refused at once and deleted after the response; others stay", async () => {
    const removedId = await memberNamed("Rob");
    const removed = await jobOf(fixture.organizationId, removedId, "member");
    const owners = await jobOf(fixture.organizationId, fixture.userId, "owner");
    await removeMember(fixture.workspace, `${removedId}@example.com`, runtime);
    const refused = await authenticateAgentToken(removed.token);
    assert.ok(!refused.ok, "their token is refused once the removal commits");
    const tombstoned = await rowOf(removed.id);
    assert.ok(tombstoned?.deletedAt);
    await afterResponse();
    assert.ok(await isGone(removed));
    const kept = await rowOf(owners.id);
    assert.equal(kept?.deletedAt, null);
  });

  test("leaving retires the leaver's sessions", async () => {
    const leaverId = await memberNamed("Lee");
    const leaving = await jobOf(fixture.organizationId, leaverId, "member");
    const leaver = createWorkspaceContext({
      actor: { id: leaverId, name: "Lee", type: "user" },
      organizationId: fixture.organizationId,
      role: "member",
      userId: leaverId,
    });
    await leaveWorkspace(leaver, runtime);
    await afterResponse();
    assert.ok(await isGone(leaving));
  });

  test("a deleted workspace's sessions are deleted on the platform once its rows are gone", async () => {
    const doomed = await createTestWorkspace("Dot");
    try {
      const job = await jobOf(doomed.organizationId, doomed.userId, "owner");
      await deleteWorkspace(doomed.workspace, "Dot's workspace", runtime);
      assert.equal(await rowOf(job.id), null);
      assert.ok(await fake.getSession(job.sessionId), "deleted after the response");
      await afterResponse();
      assert.ok(await isGone(job));
    } finally {
      await doomed.remove();
    }
  });
});
