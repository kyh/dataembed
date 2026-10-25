import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";

/**
 * The copilot's approval gate and its membership re-check. The cases that reach a member's
 * workspace run against a real database: the app's test script points POSTGRES_URL at a
 * placeholder, so this file swaps in TEST_POSTGRES_URL before the database client loads (hence
 * the dynamic imports).
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";
if (databaseUrl) {
  process.env.POSTGRES_URL = databaseUrl;
}

const { COPILOT_AUTHENTICATOR } = await import("@repo/service/agent-tools/copilot-auth");
const { runAction } = await import("@repo/service/agent-tools/run-action");
const { callApprovalStatus } = await import("./copilot-tool");

const callerFor = (organizationId: string, principalId: string): CopilotCaller => ({
  attributes: { organizationId, threadId: randomUUID() },
  authenticator: COPILOT_AUTHENTICATOR,
  principalId,
  principalType: "user",
});

describe("copilot approval", async () => {
  const { createRecord } = await import("@repo/service/agent-tools/create-record");
  const { queryRecords } = await import("@repo/service/agent-tools/query-records");

  const caller = callerFor("org_approval_test", "user_approval_test");

  test("input that doesn't parse waits for the person", async () => {
    assert.equal(
      await callApprovalStatus(runAction, caller, { actionId: "web-search" }),
      "user-approval",
    );
    assert.equal(await callApprovalStatus(runAction, caller), "user-approval");
  });

  test("an unverified caller fails closed", async () => {
    const status = await callApprovalStatus(runAction, null, {
      actionId: "web-search",
      pluginId: "web-search",
    });
    assert.equal(status, "user-approval");
  });

  test("tools without a per-call check follow whether they write", async () => {
    assert.equal(
      await callApprovalStatus(createRecord, caller, { object: "people", values: {} }),
      "user-approval",
    );
    assert.equal(
      await callApprovalStatus(queryRecords, caller, { object: "people" }),
      "not-applicable",
    );
  });
});

describe("copilot calls for a workspace member", { skip }, async () => {
  const { eq } = await import("@repo/db");
  const { db } = await import("@repo/db/drizzle-client");
  const { member } = await import("@repo/db/drizzle-schema-auth");
  const fixtures = await import("@repo/service/testing/workspace-fixture");
  const { NOT_A_MEMBER_MESSAGE, memberWorkspace } = await import("./copilot-member");
  const { stepModel } = await import("./copilot-model");

  let fixture: Awaited<ReturnType<typeof fixtures.createTestWorkspace>>;
  let caller: CopilotCaller;

  before(async () => {
    fixture = await fixtures.createTestWorkspace();
    caller = callerFor(fixture.organizationId, fixture.userId);
  });

  after(async () => {
    await fixture.remove();
    await fixtures.closeTestPools();
  });

  test("a read-only plugin action runs without asking", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "web-search",
      input: { query: "acme" },
      pluginId: "web-search",
    });
    assert.equal(status, "not-applicable");
  });

  test("an action that can write waits for the person", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "run-column",
      pluginId: "ai-enrich",
      target: { attribute: "summary", object: "companies" },
    });
    assert.equal(status, "user-approval");
  });

  test("an unknown action waits for the person", async () => {
    const status = await callApprovalStatus(runAction, caller, {
      actionId: "no-such-action",
      pluginId: "web-search",
    });
    assert.equal(status, "user-approval");
  });

  test("a member's calls act in their workspace", async () => {
    const workspace = await memberWorkspace(caller);
    assert.equal(workspace.organizationId, fixture.organizationId);
    assert.equal(workspace.userId, fixture.userId);
  });

  test("once the person is removed, tool calls (memberWorkspace), approvals and model steps refuse", async () => {
    await db.delete(member).where(eq(member.userId, fixture.userId));
    const refused = { message: NOT_A_MEMBER_MESSAGE };
    await assert.rejects(memberWorkspace(caller), refused);
    await assert.rejects(
      callApprovalStatus(runAction, caller, {
        actionId: "web-search",
        input: { query: "acme" },
        pluginId: "web-search",
      }),
      refused,
    );
    await assert.rejects(stepModel(caller), refused);
  });

  test("someone who never belonged to the workspace is refused too", async () => {
    await assert.rejects(memberWorkspace(callerFor(fixture.organizationId, randomUUID())), {
      message: NOT_A_MEMBER_MESSAGE,
    });
  });
});
