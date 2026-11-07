import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { z } from "zod";

import { callerFor } from "./copilot-test-helpers";

/**
 * The copilot's tools against a real database: the set a person's role allows now, resolved
 * afresh every turn, calls that go through the router as the copilot, masked labels, and a
 * person removed mid-conversation. The app's test script points POSTGRES_URL at a placeholder, so
 * this file swaps in TEST_POSTGRES_URL before the database client loads (hence the dynamic
 * imports).
 */
const databaseUrl = process.env.TEST_POSTGRES_URL;
const skip = databaseUrl ? false : "TEST_POSTGRES_URL is unset";
if (databaseUrl) {
  process.env.POSTGRES_URL = databaseUrl;
}

const { APP_URL } = await import("@repo/service/auth/app-url");
const { COPILOT_AUTHENTICATOR, COPILOT_OFF_MESSAGE } =
  await import("@repo/service/agent-tools/copilot-auth");
const { AGENT_TOOLS, agentToolsFor, findAgentTool } =
  await import("@repo/service/agent-tools/registry");
const { NO_LONGER_A_MEMBER_MESSAGE } = await import("@repo/service/workspace/resolve-workspace");
const { copilotLabel, resolveCopilotTools, runCopilotCall } = await import("./copilot-tools");

const toolNamed = (name: string) => {
  const tool = findAgentTool(name);
  assert.ok(tool, name);
  return tool;
};

/** The copilot, as the tool lists the registry builds for it see it. */
const COPILOT = { id: "copilot", name: "Copilot", type: "agent" } as const;

describe("the copilot's tools, without a database", () => {
  test("labels never show a secret", () => {
    const secrets = copilotLabel(toolNamed("plugins_set_secrets"), {
      pluginId: "web-search",
      secrets: { exaApiKey: "sk-live" },
    });
    assert.doesNotMatch(secrets, /sk-live/u);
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
  const { setPluginEnabled } = await import("@repo/service/plugins/runtime");
  const fixtures = await import("@repo/service/testing/workspace-fixture");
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
    await fixtures.bootstrapTestWorkspace(fixture.organizationId);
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
    const caller = callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, memberId);
    const names = async () => Object.keys(await resolveCopilotTools(caller));
    const asMember = await names();
    assert.deepEqual(
      asMember,
      agentToolsFor({ actor: COPILOT, role: "member", scopes: "all" }).map((tool) => tool.name),
    );
    assert.equal(asMember.includes("workspace_rename"), false);
    assert.ok(asMember.includes("records_update") && asMember.includes("workspace_leave"));

    await setRole(memberId, "admin");
    try {
      const asAdmin = await names();
      assert.deepEqual(
        asAdmin,
        agentToolsFor({ actor: COPILOT, role: "admin", scopes: "all" }).map((tool) => tool.name),
      );
      assert.ok(asAdmin.includes("workspace_rename") && asAdmin.includes("workspace_invite"));
      assert.equal(asAdmin.includes("workspace_delete"), false);
    } finally {
      await setRole(memberId, "member");
    }
    assert.deepEqual(await names(), asMember);
    const owner = Object.keys(
      await resolveCopilotTools(
        callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, fixture.userId),
      ),
    );
    assert.equal(owner.length, AGENT_TOOLS.length);
  });

  test("calls go through the router as the copilot, for its person, with their role", async () => {
    const caller = callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, memberId);
    const created = await runCopilotCall(
      toolNamed("records_create"),
      { object: "companies", records: [{ values: { name: "Copilot Co" } }] },
      caller,
    );
    const { record } = z
      .object({ record: z.object({ id: z.string(), url: z.string() }) })
      .parse(created);
    assert.ok(
      record.url.startsWith(`${APP_URL}/${fixture.slug}/objects/companies/`),
      `a link into the workspace: ${record.url}`,
    );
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

  test("the copilot makes a board of deals by stage in one call, labelled by its subject", async () => {
    const caller = callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, memberId);
    const input = {
      name: "Pipeline",
      object: "deals",
      options: { groupBy: "stage" },
      type: "kanban/board",
    };
    assert.equal(copilotLabel(toolNamed("views_create"), input), "Create a view: deals · Pipeline");
    const created = z
      .object({ view: z.object({ options: z.object({ groupBy: z.string() }), type: z.string() }) })
      .parse(await runCopilotCall(toolNamed("views_create"), input, caller));
    assert.deepEqual(created.view, { options: { groupBy: "stage" }, type: "kanban/board" });
  });

  test("once it is turned off, a running turn's calls and steps are refused and change nothing", async () => {
    const caller = callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, memberId);
    const { record } = z
      .object({ record: z.object({ id: z.string() }) })
      .parse(
        await runCopilotCall(
          toolNamed("records_create"),
          { object: "companies", records: [{ values: { name: "Before Off" } }] },
          caller,
        ),
      );
    const company = { object: "companies", recordId: record.id };
    const stored = () => runCopilotCall(toolNamed("records_get"), company, caller);
    const write = () =>
      runCopilotCall(
        toolNamed("records_update"),
        { ...company, values: { name: "After" } },
        caller,
      );

    await setPluginEnabled(fixture.workspace, { enabled: false, pluginId: "copilot" });
    try {
      const refused = { message: COPILOT_OFF_MESSAGE };
      await assert.rejects(write(), refused);
      await assert.rejects(stored(), refused);
      await assert.rejects(resolveCopilotTools(caller), refused);
      await assert.rejects(stepModel(caller), refused);
    } finally {
      await setPluginEnabled(fixture.workspace, { enabled: true, pluginId: "copilot" });
    }
    assert.match(JSON.stringify(await stored()), /Before Off/u);
    await write();
    assert.match(JSON.stringify(await stored()), /"After"/u);
  });

  test("once the person is removed, tools, calls and model steps refuse in safe words", async () => {
    const caller = callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, memberId);
    await db.delete(member).where(eq(member.userId, memberId));
    const refused = { message: NO_LONGER_A_MEMBER_MESSAGE };
    await assert.rejects(resolveCopilotTools(caller), refused);
    await assert.rejects(runCopilotCall(toolNamed("workspace_get"), {}, caller), refused);
    await assert.rejects(stepModel(caller), refused);
    await assert.rejects(
      resolveCopilotTools(callerFor(COPILOT_AUTHENTICATOR, fixture.organizationId, randomUUID())),
      refused,
    );
  });
});
