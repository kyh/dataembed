import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { AllowanceAgent, Approval } from "@repo/contract/approval/approval-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, approvalAllowance, pendingApproval } from "@repo/db/drizzle-schema";
import { oauthClient, oauthConsent, user } from "@repo/db/drizzle-schema-auth";
import postgres from "postgres";

import { authenticateApiKey } from "../api-keys/api-key-auth";
import { createApiKey } from "../api-keys/api-keys";
import { causesOf } from "../datasource/driver-error";
import { revokeConnectedApp } from "../oauth/connected-apps";
import type { RequestPrincipal } from "../orpc-context";
import { agentPrincipal } from "../testing/agent-sessions";
import { heldAs } from "../testing/approvals";
import { dbSuiteSkip } from "../testing/db-suite";
import { routerClientFor } from "../testing/router-client";
import { fakeSession } from "../testing/session";
import type { TestWorkspace } from "../testing/workspace-fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { allow } from "./approval-allowances";

const as = (userId: string, name?: string) =>
  routerClientFor({ kind: "session", session: fakeSession({ name, userId }) });

const sameAgent = (one: AllowanceAgent, other: AllowanceAgent) =>
  JSON.stringify(one) === JSON.stringify(other);

const refusedBy = (write: () => Promise<void>, constraint: string) =>
  assert.rejects(
    write,
    (error) =>
      causesOf(error).some(
        (cause) =>
          cause instanceof postgres.PostgresError &&
          cause.code === "23514" &&
          cause.constraint_name === constraint,
      ),
    constraint,
  );

describe("allowances", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let adminId = "";
  let memberId = "";

  const keyWith = async (name: string, scope: Scope = "admin") => {
    const { apiKey, token } = await createApiKey(fixture.workspace, { name, scope });
    const found = await authenticateApiKey(token);
    assert.ok(found.ok, name);
    const principal: RequestPrincipal = { key: found.key, kind: "api_key" };
    const agent: AllowanceAgent = { keyId: apiKey.id, kind: "api_key" };
    return { agent, principal };
  };

  const rename = (principal: RequestPrincipal, name: string) =>
    routerClientFor(principal).workspace.rename({ name, workspace: fixture.slug });

  const alwaysAllowed = async (pending: Promise<object>) => {
    const held = await heldAs(pending);
    const { approval } = await as(adminId, "Ada").approvals.approve({
      always: true,
      approval: held.id,
      workspace: fixture.slug,
    });
    return approval;
  };

  const allowancesOf = async (agent: AllowanceAgent) => {
    const { allowances } = await as(memberId).approvals.allowances({ workspace: fixture.slug });
    return allowances.filter((allowance) => sameAgent(allowance.agent, agent));
  };

  const newestApproved = async (): Promise<Approval> => {
    const { approvals } = await as(fixture.userId).approvals.list({
      status: "approved",
      workspace: fixture.slug,
    });
    const [newest] = approvals;
    assert.ok(newest, "an approved one");
    return newest;
  };

  before(async () => {
    fixture = await createTestWorkspace("Rae");
    adminId = await addMember(fixture.organizationId, "admin", "Ada");
    memberId = await addMember(fixture.organizationId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(eq(user.id, adminId));
    await db.delete(user).where(eq(user.id, memberId));
    await closeTestPools();
  });

  test("always allowing a key a tool runs its later calls to it at once, each recorded as an approval", async () => {
    const key = await keyWith("Renamer");
    const approved = await alwaysAllowed(rename(key.principal, "First"));
    assert.deepEqual(
      [approved.byAllowance, approved.decidedByName, approved.run.state],
      [false, "Ada", "succeeded"],
      "the click itself is a person's approval",
    );
    const [allowance, ...more] = await allowancesOf(key.agent);
    assert.ok(allowance, "listed, for any member");
    assert.deepEqual(more, []);
    assert.deepEqual([allowance.procedure, allowance.createdByName], ["workspace.rename", "Ada"]);

    const renamed = await rename(key.principal, "Second");
    assert.equal(renamed.workspace.name, "Second", "it ran without waiting");
    const recorded = await newestApproved();
    assert.ok(recorded.status === "approved", recorded.status);
    assert.deepEqual(
      [recorded.byAllowance, recorded.decidedByName, recorded.summary, recorded.run],
      [true, "Ada", "Rename the workspace: Second", { outcome: null, state: "succeeded" }],
    );
    const { approval: asked } = await routerClientFor(key.principal).approvals.get({
      approval: recorded.id,
      workspace: fixture.slug,
    });
    assert.ok(asked.status === "approved" && asked.run.state === "succeeded");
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
    const copilot = await agentPrincipal(fixture.organizationId, fixture.userId, "owner");
    await heldAs(rename(copilot, "Not allowed either"));
  });

  test("an allowed call that fails tells its agent why, and its approval says so", async () => {
    const key = await keyWith("Confused revoker");
    const revoking = (ref: string) =>
      routerClientFor(key.principal).apiKeys.revoke({ key: ref, workspace: fixture.slug });
    await alwaysAllowed(revoking("No such key"));
    const message = 'No API key named "Still no such key" in this workspace.';
    await assert.rejects(revoking("Still no such key"), { code: "NOT_FOUND", message });
    const recorded = await newestApproved();
    assert.ok(recorded.status === "approved", recorded.status);
    assert.deepEqual(
      [recorded.byAllowance, recorded.run],
      [true, { error: message, state: "failed" }],
    );
  });

  test("an allowance never widens what its agent may do", async () => {
    const key = await keyWith("Writer", "write");
    await allow(db, {
      agent: key.agent,
      by: adminId,
      organizationId: fixture.organizationId,
      procedure: "workspace.rename",
    });
    const newest = await newestApproved();
    await assert.rejects(rename(key.principal, "Beyond its scope"), { code: "FORBIDDEN" });
    const stillNewest = await newestApproved();
    assert.equal(stillNewest.id, newest.id, "nothing ran, nothing recorded");
  });

  test("revoking an allowance makes its agent ask again; only owners and admins revoke it", async () => {
    const key = await keyWith("Revoked renamer");
    await alwaysAllowed(rename(key.principal, "Before revoking"));
    const [allowance] = await allowancesOf(key.agent);
    assert.ok(allowance);
    const ref = { allowance: allowance.id, workspace: fixture.slug };
    await assert.rejects(as(memberId).approvals.revokeAllowance(ref), { code: "FORBIDDEN" });
    await assert.rejects(routerClientFor(key.principal).approvals.revokeAllowance(ref), {
      code: "FORBIDDEN",
    });
    const revoked = await as(adminId).approvals.revokeAllowance(ref);
    assert.deepEqual(revoked.allowance, allowance);
    assert.deepEqual(await allowancesOf(key.agent), []);
    await heldAs(rename(key.principal, "After revoking"));
    await assert.rejects(as(adminId).approvals.revokeAllowance(ref), { code: "NOT_FOUND" });
  });

  test("a thread's allowance ends with it, and a connected app's with its grant", async () => {
    const copilot = await agentPrincipal(fixture.organizationId, fixture.userId, "owner");
    const thread: AllowanceAgent = { agentSessionId: copilot.agentSessionId, kind: "agent" };
    await alwaysAllowed(rename(copilot, "By the copilot"));
    const again = await rename(copilot, "Again");
    assert.equal(again.workspace.name, "Again", "it ran without waiting");
    const [threadAllowance] = await allowancesOf(thread);
    assert.equal(threadAllowance?.procedure, "workspace.rename");
    await db.delete(agentSession).where(eq(agentSession.id, copilot.agentSessionId));
    assert.deepEqual(await allowancesOf(thread), []);

    const clientId = `client-${randomUUID()}`;
    const consentId = randomUUID();
    await db.insert(oauthClient).values({
      clientId,
      id: randomUUID(),
      name: "Claude",
      redirectUris: ["http://127.0.0.1/callback"],
    });
    await db.insert(oauthConsent).values({
      clientId,
      id: consentId,
      referenceId: fixture.organizationId,
      scopes: ["read", "write", "admin"],
      userId: fixture.userId,
    });
    const app: RequestPrincipal = {
      grant: {
        consentId,
        name: "Claude via Rae",
        organizationId: fixture.organizationId,
        role: "owner",
        scope: "admin",
        userId: fixture.userId,
      },
      kind: "oauth",
    };
    const appAgent: AllowanceAgent = { appId: consentId, kind: "oauth" };
    await alwaysAllowed(rename(app, "By the app"));
    const byApp = await rename(app, "By the app again");
    assert.equal(byApp.workspace.name, "By the app again", "it ran without waiting");
    await revokeConnectedApp(fixture.workspace, consentId);
    assert.deepEqual(await allowancesOf(appAgent), []);
    await db.delete(oauthClient).where(eq(oauthClient.clientId, clientId));
  });

  test("an approval whose thread has ended can't be always allowed", async () => {
    const copilot = await agentPrincipal(fixture.organizationId, fixture.userId, "owner");
    const held = await heldAs(rename(copilot, "Never run"));
    await db.delete(agentSession).where(eq(agentSession.id, copilot.agentSessionId));
    await assert.rejects(
      as(adminId).approvals.approve({ always: true, approval: held.id, workspace: fixture.slug }),
      {
        code: "CONFLICT",
        message: "Copilot via Rae can't make this change: This agent session has ended.",
      },
    );
  });

  test("the store refuses an allowance naming no agent or two, and an allowed run still pending", async () => {
    const key = await keyWith("Checked");
    const copilot = await agentPrincipal(fixture.organizationId, fixture.userId, "owner");
    const named = { organizationId: fixture.organizationId, procedure: "workspace.rename" };
    await refusedBy(async () => {
      await db.insert(approvalAllowance).values(named);
    }, "approval_allowance_agent_check");
    await refusedBy(async () => {
      await db.insert(approvalAllowance).values({
        ...named,
        agentSessionId: copilot.agentSessionId,
        apiKeyId: key.agent.kind === "api_key" ? key.agent.keyId : null,
      });
    }, "approval_allowance_agent_check");
    const held = await heldAs(rename(key.principal, "Still waiting"));
    await refusedBy(async () => {
      await db
        .update(pendingApproval)
        .set({ byAllowance: true })
        .where(eq(pendingApproval.id, held.id));
    }, "pending_approval_by_allowance_check");
  });
});
