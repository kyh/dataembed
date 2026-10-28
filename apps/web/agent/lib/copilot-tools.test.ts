import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { z } from "zod";

/**
 * The copilot's tools against a real database: the set a person's role allows now, resolved
 * afresh every turn, calls that go through the router as the copilot, approvals, labels, and a
 * person removed mid-conversation. The app's test script points POSTGRES_URL at a placeholder, so
 * this file swaps in TEST_POSTGRES_URL before the database client loads (hence the dynamic
 * imports).
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";
if (databaseUrl) {
  process.env.POSTGRES_URL = databaseUrl;
}

const { COPILOT_AUTHENTICATOR } = await import("@repo/service/agent-tools/copilot-auth");
const { AGENT_TOOLS, agentToolsFor, findAgentTool } =
  await import("@repo/service/agent-tools/registry");
const { always, never } = await import("eve/tools/approval");
const { copilotApproval, copilotLabel, NOT_A_MEMBER_MESSAGE, resolveCopilotTools, runCopilotCall } =
  await import("./copilot-tools");

const callerFor = (organizationId: string, principalId: string): CopilotCaller => ({
  attributes: { organizationId, threadId: randomUUID() },
  authenticator: COPILOT_AUTHENTICATOR,
  principalId,
  principalType: "user",
});

const toolNamed = (name: string) => {
  const tool = findAgentTool(name);
  assert.ok(tool, name);
  return tool;
};

describe("the copilot's tools, without a database", () => {
  test("the person approves writes and calls that reach outside, and nothing else", () => {
    for (const tool of AGENT_TOOLS) {
      const expected = tool.needsApproval ? always() : never();
      assert.equal(String(copilotApproval(tool)), String(expected), tool.name);
    }
    assert.notEqual(String(always()), String(never()));
    assert.equal(toolNamed("plugins_run_action").needsApproval, true);
    assert.equal(toolNamed("data_sources_test_connection").needsApproval, true);
    assert.equal(toolNamed("workspace_members").needsApproval, false);
  });

  test("labels name what a call acts on and never show a secret", () => {
    assert.equal(
      copilotLabel(toolNamed("workspace_remove_member"), { email: "ada@acme.com" }),
      "Remove a member: ada@acme.com",
    );
    assert.equal(
      copilotLabel(toolNamed("records_delete"), { object: "people", recordIds: ["1", "2", "3"] }),
      "Delete records: people · 3 records",
    );
    const connect = copilotLabel(toolNamed("data_sources_create"), {
      database: "crm",
      host: "db.example.com",
      name: "Production",
      password: "hunter2",
      username: "crm",
    });
    assert.equal(connect, "Connect a data source: Production");
    const secrets = copilotLabel(toolNamed("plugins_set_secrets"), {
      pluginId: "web-search",
      secrets: { exaApiKey: "sk-live" },
    });
    assert.doesNotMatch(secrets, /sk-live/u);
    assert.equal(copilotLabel(toolNamed("workspace_get"), {}), "Get the workspace");
  });

  test("an unverified caller gets no tools and makes no calls", async () => {
    await assert.rejects(resolveCopilotTools(null), /no verified dataembed user/u);
    await assert.rejects(
      runCopilotCall(toolNamed("workspace_get"), {}, null),
      /no verified dataembed user/u,
    );
  });
});

describe("the copilot's tools for a workspace member", { skip }, async () => {
  const { and, eq } = await import("@repo/db");
  const { db } = await import("@repo/db/drizzle-client");
  const { member, user } = await import("@repo/db/drizzle-schema-auth");
  const fixtures = await import("@repo/service/testing/workspace-fixture");
  const { ensureWorkspace } = await import("@repo/service/crm/bootstrap");
  const { stepModel } = await import("./copilot-model");

  let fixture: Awaited<ReturnType<typeof fixtures.createTestWorkspace>>;
  let memberId = "";

  const setRole = (userId: string, role: "admin" | "member" | "owner") =>
    db
      .update(member)
      .set({ role })
      .where(and(eq(member.organizationId, fixture.organizationId), eq(member.userId, userId)));

  before(async () => {
    fixture = await fixtures.createTestWorkspace();
    await ensureWorkspace(fixture.organizationId);
    memberId = randomUUID();
    await db.insert(user).values({ email: `${memberId}@example.com`, id: memberId, name: "Mo" });
    await db.insert(member).values({
      createdAt: new Date(),
      id: randomUUID(),
      organizationId: fixture.organizationId,
      role: "member",
      userId: memberId,
    });
  });

  after(async () => {
    await db.delete(user).where(eq(user.id, memberId));
    await fixture.remove();
    await fixtures.closeTestPools();
  });

  test("each turn resolves the tools the person's role allows now, the same ones MCP lists", async () => {
    const caller = callerFor(fixture.organizationId, memberId);
    const names = async () => Object.keys(await resolveCopilotTools(caller));
    const asMember = await names();
    assert.deepEqual(
      asMember,
      agentToolsFor({ role: "member", scopes: "all" }).map((tool) => tool.name),
    );
    assert.equal(asMember.includes("workspace_rename"), false);
    assert.ok(asMember.includes("records_update") && asMember.includes("workspace_leave"));

    await setRole(memberId, "admin");
    try {
      const asAdmin = await names();
      assert.deepEqual(
        asAdmin,
        agentToolsFor({ role: "admin", scopes: "all" }).map((tool) => tool.name),
      );
      assert.ok(asAdmin.includes("workspace_rename") && asAdmin.includes("workspace_invite"));
      assert.equal(asAdmin.includes("workspace_delete"), false);
    } finally {
      await setRole(memberId, "member");
    }
    assert.deepEqual(await names(), asMember);
    const owner = Object.keys(
      await resolveCopilotTools(callerFor(fixture.organizationId, fixture.userId)),
    );
    assert.equal(owner.length, AGENT_TOOLS.length);
  });

  test("calls go through the router as the copilot, for its person, with their role", async () => {
    const caller = callerFor(fixture.organizationId, memberId);
    const created = await runCopilotCall(
      toolNamed("records_create"),
      { object: "companies", records: [{ values: { name: "Copilot Co" } }] },
      caller,
    );
    const { record } = z
      .object({ record: z.object({ id: z.string(), url: z.string() }) })
      .parse(created);
    assert.match(record.url, /^http:\/\/localhost:\d+\/objects\/companies\//u);
    const events = await runCopilotCall(
      toolNamed("records_events"),
      { object: "companies", recordId: record.id },
      caller,
    );
    assert.match(JSON.stringify(events), /"actor":"Copilot \(agent\)"/u);
    // A member's copilot asking for an admin's operation hears the role's refusal.
    await assert.rejects(runCopilotCall(toolNamed("workspace_rename"), { name: "Mine" }, caller), {
      message: "Only workspace owners and admins can do this. Ask an owner or admin.",
    });
    // Excluded operations aren't tools at all.
    assert.equal(findAgentTool("workspace_switch"), undefined);
    assert.equal(findAgentTool("agent_token"), undefined);
  });

  test("once the person is removed, tools, calls and model steps refuse in safe words", async () => {
    const caller = callerFor(fixture.organizationId, memberId);
    await db.delete(member).where(eq(member.userId, memberId));
    const refused = { message: NOT_A_MEMBER_MESSAGE };
    await assert.rejects(resolveCopilotTools(caller), refused);
    await assert.rejects(runCopilotCall(toolNamed("workspace_get"), {}, caller), refused);
    await assert.rejects(stepModel(caller), refused);
    await assert.rejects(
      resolveCopilotTools(callerFor(fixture.organizationId, randomUUID())),
      refused,
    );
  });
});
