import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { organization, user } from "@repo/db/drizzle-schema-auth";

import { getAuth } from "../auth/auth";
import { deleteWorkspace, leaveWorkspace, removeMember } from "../crm/team";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { createFakeAgentPlatform } from "../testing/fake-agent-platform";
import type { FakeAgentPlatform } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { startJob } from "./jobs";
import { AgentPlatformError } from "./platform";
import type { AgentRuntime } from "./runtime";
import { authenticateAgentToken } from "./session-principal";

/**
 * Sessions retired with the membership or workspace they belong to: a removed or departing
 * member's are refused at once and deleted on the platform after the response; a deleted
 * workspace's are deleted on the platform before its rows go, or the delete is refused.
 */

const rowOf = async (id: string) => {
  const row = await db.query.agentSession.findFirst({ where: { id } });
  return row ?? null;
};

const workspaceExists = async (organizationId: string) =>
  (await db.$count(organization, eq(organization.id, organizationId))) > 0;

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

  test("closing an account retires the person's sessions", async () => {
    const closingId = await memberNamed("Cal");
    const closing = await jobOf(fixture.organizationId, closingId, "member");
    const { internalAdapter } = await getAuth().$context;
    await internalAdapter.deleteUser(closingId);
    const refused = await authenticateAgentToken(closing.token);
    assert.ok(!refused.ok, "their token is refused once the account is gone");
    const tombstoned = await rowOf(closing.id);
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
          deleteVault: () => Promise.reject(new AgentPlatformError("unavailable", "timed out")),
        },
      };
      await assert.rejects(
        deleteWorkspace(kept.workspace, "Kit's workspace", failing),
        hasCode("SERVICE_UNAVAILABLE"),
      );
      assert.equal(await workspaceExists(kept.organizationId), true);
      const refused = await authenticateAgentToken(job.token);
      assert.ok(!refused.ok, "its sessions were retired");
      const tombstoned = await rowOf(job.id);
      assert.ok(tombstoned?.deletedAt, "its tombstone stays for the retry");
      await deleteWorkspace(kept.workspace, "Kit's workspace", runtime);
      assert.ok(await isGone(job));
      assert.equal(await workspaceExists(kept.organizationId), false);
    } finally {
      await kept.remove();
    }
  });

  /**
   * Starts a job in a new workspace that is deleted, its sessions retired and purged, while the
   * start waits on the platform's `step`: the start fails, and what it made there is deleted.
   */
  const startRacingDelete = async (step: "createSession" | "createVault") => {
    const doomed = await createTestWorkspace("Vic");
    try {
      const sessions: string[] = [];
      const vaults: string[] = [];
      const deleteDoomed = () => deleteWorkspace(doomed.workspace, "Vic's workspace", runtime);
      const racing: AgentRuntime = {
        ...runtime,
        platform: {
          ...fake,
          createSession: async (input) => {
            if (step === "createSession") {
              await deleteDoomed();
            }
            const session = await fake.createSession(input);
            sessions.push(session.id);
            return session;
          },
          createVault: async (input) => {
            if (step === "createVault") {
              await deleteDoomed();
            }
            const vault = await fake.createVault(input);
            vaults.push(vault.id);
            return vault;
          },
        },
      };
      const owner = createWorkspaceContext({
        actor: { id: doomed.userId, name: "Vic", type: "user" },
        organizationId: doomed.organizationId,
        role: "owner",
        userId: doomed.userId,
      });
      await assert.rejects(
        startJob(racing, owner, { kind: "import", task: "Find companies", title: "Import" }),
        hasCode("CONFLICT"),
      );
      assert.equal(await workspaceExists(doomed.organizationId), false);
      const [vaultId, ...moreVaults] = vaults;
      assert.ok(vaultId !== undefined && moreVaults.length === 0, "one vault was made");
      assert.throws(() => fake.credentials(vaultId), "its vault was deleted");
      assert.equal(sessions.length, step === "createSession" ? 1 : 0);
      for (const sessionId of sessions) {
        assert.equal(await fake.getSession(sessionId), null, "its session was deleted");
      }
    } finally {
      await doomed.remove();
    }
  };

  test("a workspace deleted while a start makes its vault leaves no vault behind", async () => {
    await startRacingDelete("createVault");
  });

  test("a workspace deleted while a start makes its session leaves no session or vault behind", async () => {
    await startRacingDelete("createSession");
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
