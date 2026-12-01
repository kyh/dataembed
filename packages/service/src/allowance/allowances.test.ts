import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { AllowanceAgent } from "@repo/contract/allowance/allowance-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, allowances, approvals } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import { createApiKey } from "../api-key/api-keys.ts";
import { revokeConnectedApp } from "../connected-app/connected-apps.ts";
import type { RequestPrincipal } from "../orpc-context.ts";
import { agentPrincipal } from "../testing/agent-sessions.ts";
import { heldAs } from "../testing/approvals.ts";
import { connectTestApp } from "../testing/connected-apps.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, violatesCheck } from "../testing/errors.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { allow } from "./allowances.ts";

const as = (userId: string, name?: string) =>
  routerClientFor({ kind: "user", session: fakeSession({ name, userId }) });

const sameAgent = (one: AllowanceAgent, other: AllowanceAgent) =>
  JSON.stringify(one) === JSON.stringify(other);

const refusedBy = async (write: () => Promise<void>, constraint: string) => {
  await assert.rejects(write, violatesCheck(constraint), constraint);
};

describe("allowances", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  let memberId = "";

  const keyWith = async (name: string, scope: Scope = "admin") => {
    const { apiKey, token } = await createApiKey(fixture.workspace, { name, scope });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok, name);
    const principal: RequestPrincipal = { key: found.key, kind: "api_key" };
    const agent: AllowanceAgent = { apiKeyId: apiKey.id, kind: "api_key" };

    return { agent, principal };
  };

  const rename = async (principal: RequestPrincipal, name: string) =>
    await routerClientFor(principal).workspaces.setName({ name, workspace: fixture.slug });

  const alwaysAllowed = async (pending: Promise<object>) => {
    const held = await heldAs(pending);

    const { approval } = await as(adminId, "Ada").approvals.approve({
      always: true,
      approvalId: held.id,
      workspace: fixture.slug,
    });

    return approval;
  };

  const allowancesOf = async (agent: AllowanceAgent) => {
    const { allowances: listed } = await as(memberId).allowances.list({
      workspace: fixture.slug,
    });

    return listed.filter((allowance) => sameAgent(allowance.agent, agent));
  };

  const newestAllowed = async () => {
    const { approvals: allowed } = await as(fixture.userId).approvals.list({
      status: "allowed",
      workspace: fixture.slug,
    });

    const [newest] = allowed;
    assert.ok(newest, "an allowed one");

    return newest;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rae");
    adminId = await addMember(fixture.workspaceId, "admin", "Ada");
    memberId = await addMember(fixture.workspaceId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(eq(users.id, adminId));
    await db.delete(users).where(eq(users.id, memberId));
    await closeTestPools();
  });

  test("always allowing a key a tool runs its later calls to it at once, each recorded as an approval", async () => {
    const key = await keyWith("Renamer");
    const approved = await alwaysAllowed(rename(key.principal, "First"));
    assert.deepEqual(
      [approved.status, approved.decidedByName, approved.run.state],
      ["approved", "Ada", "succeeded"],
      "the click itself is a person's approval",
    );
    const [allowance, ...more] = await allowancesOf(key.agent);
    assert.ok(allowance, "listed, for any member");
    assert.deepEqual(more, []);
    assert.deepEqual([allowance.procedure, allowance.createdByName], ["workspaces.setName", "Ada"]);

    const renamed = await rename(key.principal, "Second");
    assert.equal(renamed.workspace.name, "Second", "it ran without waiting");
    const recorded = await newestAllowed();
    assert.ok(recorded.status === "allowed", recorded.status);
    assert.deepEqual(
      [recorded.decidedByName, recorded.summary, recorded.run],
      ["Ada", "Rename the workspace: Second", { outcome: null, state: "succeeded" }],
    );

    const { approval: asked } = await routerClientFor(key.principal).approvals.get({
      approvalId: recorded.id,
      workspace: fixture.slug,
    });

    assert.ok(asked.status === "allowed" && asked.run.state === "succeeded");
    assert.deepEqual(asked.run.result, renamed, "only the asker reads its answer");
  });

  test("an allowance reaches only its agent and its tool", async () => {
    const key = await keyWith("Allowed renamer");
    await alwaysAllowed(rename(key.principal, "Allowed"));
    await heldAs(
      routerClientFor(key.principal).apiKeys.revoke({
        key: "No such key",
        workspace: fixture.slug,
      }),
    );
    const other = await keyWith("Other renamer");
    await heldAs(rename(other.principal, "Not allowed"));
    const copilot = await agentPrincipal(fixture.workspaceId, fixture.userId, "owner");
    await heldAs(rename(copilot, "Not allowed either"));
  });

  test("an allowed call that fails tells its agent why, and its approval says so", async () => {
    const key = await keyWith("Confused revoker");

    const revoking = async (ref: string) =>
      await routerClientFor(key.principal).apiKeys.revoke({ key: ref, workspace: fixture.slug });

    await alwaysAllowed(revoking("No such key"));
    const message = 'No API key named "Still no such key" in this workspace.';
    await assert.rejects(revoking("Still no such key"), { code: "NOT_FOUND", message });
    const recorded = await newestAllowed();
    assert.ok(recorded.status === "allowed", recorded.status);
    assert.deepEqual(recorded.run, { error: message, state: "failed" });
  });

  test("an allowance never widens what its agent may do", async () => {
    const key = await keyWith("Writer", "write");
    await allow(db, {
      agent: key.agent,
      by: adminId,
      procedure: "workspaces.setName",
      workspaceId: fixture.workspaceId,
    });
    const newest = await newestAllowed();
    await assert.rejects(rename(key.principal, "Beyond its scope"), { code: "FORBIDDEN" });
    const stillNewest = await newestAllowed();
    assert.equal(stillNewest.id, newest.id, "nothing ran, nothing recorded");
  });

  test("revoking an allowance makes its agent ask again; only owners and admins revoke it", async () => {
    const key = await keyWith("Revoked renamer");
    await alwaysAllowed(rename(key.principal, "Before revoking"));
    const [allowance] = await allowancesOf(key.agent);
    assert.ok(allowance);
    const ref = { allowanceId: allowance.id, workspace: fixture.slug };
    await assert.rejects(as(memberId).allowances.revoke(ref), { code: "FORBIDDEN" });
    await assert.rejects(routerClientFor(key.principal).allowances.revoke(ref), {
      code: "FORBIDDEN",
    });
    const revoked = await as(adminId).allowances.revoke(ref);
    assert.deepEqual(revoked.allowance, allowance);
    assert.deepEqual(await allowancesOf(key.agent), []);
    await heldAs(rename(key.principal, "After revoking"));
    await assert.rejects(as(adminId).allowances.revoke(ref), { code: "NOT_FOUND" });
  });

  test("a thread's allowance ends with it, and a connected app's with its grant", async () => {
    const copilot = await agentPrincipal(fixture.workspaceId, fixture.userId, "owner");

    const thread: AllowanceAgent = {
      agentSessionId: copilot.agentSessionId,
      kind: "agent_session",
    };

    await alwaysAllowed(rename(copilot, "By the copilot"));
    const again = await rename(copilot, "Again");
    assert.equal(again.workspace.name, "Again", "it ran without waiting");
    const [threadAllowance] = await allowancesOf(thread);
    assert.equal(threadAllowance?.procedure, "workspaces.setName");
    await db.delete(agentSessions).where(eq(agentSessions.id, copilot.agentSessionId));
    assert.deepEqual(await allowancesOf(thread), []);

    const {
      connectedAppId,
      principal: app,
      remove,
    } = await connectTestApp(fixture, "Claude via Rae");

    const appAgent: AllowanceAgent = { connectedAppId, kind: "connected_app" };
    await alwaysAllowed(rename(app, "By the app"));
    const byApp = await rename(app, "By the app again");
    assert.equal(byApp.workspace.name, "By the app again", "it ran without waiting");
    await revokeConnectedApp(fixture.workspace, connectedAppId);
    assert.deepEqual(await allowancesOf(appAgent), []);
    await remove();
  });

  test("an approval whose thread has ended can't be always allowed", async () => {
    const copilot = await agentPrincipal(fixture.workspaceId, fixture.userId, "owner");
    const held = await heldAs(rename(copilot, "Never run"));
    await db.delete(agentSessions).where(eq(agentSessions.id, copilot.agentSessionId));
    await assert.rejects(
      as(adminId).approvals.approve({ always: true, approvalId: held.id, workspace: fixture.slug }),
      {
        code: "CONFLICT",
        message: "Copilot via Rae can't make this change: This agent session has ended.",
      },
    );
  });

  test("the store refuses an allowance naming no agent or two, and an allowed run nobody decided", async () => {
    const key = await keyWith("Checked");
    const copilot = await agentPrincipal(fixture.workspaceId, fixture.userId, "owner");
    const named = { procedure: "workspaces.setName", workspaceId: fixture.workspaceId };
    const agentCheck = checkNameOf(allowances, "agent");
    await refusedBy(async () => {
      await db.insert(allowances).values(named);
    }, agentCheck);
    await refusedBy(async () => {
      await db.insert(allowances).values({
        ...named,
        agentSessionId: copilot.agentSessionId,
        apiKeyId: key.agent.kind === "api_key" ? key.agent.apiKeyId : null,
      });
    }, agentCheck);
    const held = await heldAs(rename(key.principal, "Still waiting"));
    const decisionCheck = checkNameOf(approvals, "decision");
    await refusedBy(async () => {
      await db.update(approvals).set({ status: "allowed" }).where(eq(approvals.id, held.id));
    }, decisionCheck);
  });
});
