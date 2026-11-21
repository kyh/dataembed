import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, mcpServer } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";

import { connectionHeaders, sessionConnections } from "../agent/eve-agent";
import { createAutomation } from "../automation/automations";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { eveAuthOf } from "../testing/fake-agent-platform";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { sessionWorkspace } from "../workspace/workspace-context";
import { createMcpServer, deleteMcpServer, listMcpServers, updateMcpServer } from "./mcp-servers";

const UNREACHABLE = "http://127.0.0.1:9/mcp";

describe("workspace MCP servers", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";

  const sessionOf = async (kind: "automation" | "thread", automationId: string | null = null) => {
    const [row] = await db
      .insert(agentSession)
      .values({
        automationId,
        budgetCents: 100,
        kind,
        organizationId: fixture.organizationId,
        principal: { kind: "person", userId: fixture.userId },
        title: "A session",
        userId: fixture.userId,
      })
      .returning();

    assert.ok(row);

    return eveAuthOf({
      agentSessionId: row.id,
      eveSessionNumber: 1,
      organizationId: fixture.organizationId,
      userId: fixture.userId,
    });
  };

  const namesFor = async (auth: Awaited<ReturnType<typeof sessionOf>>) => {
    const servers = await sessionConnections(auth);

    return servers.map((server) => server.name);
  };

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.organizationId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(user).where(inArray(user.id, [memberId]));
    await closeTestPools();
  });

  test("an admin adds one; its headers are sealed, only their names shown, and a failed check says so", async () => {
    const { check, server } = await createMcpServer(fixture.workspace, {
      allowedTools: [],
      description: "The team's CRM notes.",
      headers: { Authorization: "Bearer sk_live_123" },
      name: "notes",
      url: UNREACHABLE,
    });

    assert.equal(check.ok, false);
    assert.deepEqual(server.headerNames, ["Authorization"]);
    assert.doesNotMatch(JSON.stringify(await listMcpServers(fixture.workspace)), /sk_live_123/u);
    const stored = await db.query.mcpServer.findFirst({ where: { id: server.id } });
    assert.ok(stored?.secrets);
    assert.doesNotMatch(stored.secrets, /sk_live_123/u);

    const auth = await sessionOf("thread");
    assert.deepEqual(await connectionHeaders(auth, server.id), {
      Authorization: "Bearer sk_live_123",
    });

    await assert.rejects(
      createMcpServer(
        sessionWorkspace({ id: memberId, name: "Mo" }, fixture.organizationId, "member"),
        {
          allowedTools: [],
          description: "Mine.",
          headers: {},
          name: "mine",
          url: UNREACHABLE,
        },
      ),
      hasCode("FORBIDDEN"),
    );
  });

  test("a thread gets every server that is on; an automation's run only those it names", async () => {
    await createMcpServer(fixture.workspace, {
      allowedTools: ["post_message"],
      description: "Slack.",
      headers: {},
      name: "slack",
      url: UNREACHABLE,
    });

    const thread = await sessionOf("thread");
    assert.deepEqual(await namesFor(thread), ["notes", "slack"]);

    const { automation: named } = await createAutomation(fixture.workspace, {
      connections: ["slack"],
      name: "Post wins",
      prompt: "Post won deals to Slack.",
      trigger: { every: "day", kind: "schedule" },
    });

    const { automation: bare } = await createAutomation(fixture.workspace, {
      connections: [],
      name: "Quiet",
      prompt: "Tidy up.",
      trigger: { every: "day", kind: "schedule" },
    });

    assert.deepEqual(await namesFor(await sessionOf("automation", named.id)), ["slack"]);
    const bareRun = await sessionOf("automation", bare.id);
    assert.deepEqual(await namesFor(bareRun), []);
    const servers = await listMcpServers(fixture.workspace);
    const notes = servers.find((one) => one.name === "notes");
    assert.ok(notes);
    await assert.rejects(connectionHeaders(bareRun, notes.id), /may not use this MCP server/u);

    await updateMcpServer(fixture.workspace, { enabled: false, server: "slack" });
    assert.deepEqual(await namesFor(thread), ["notes"]);
    assert.deepEqual(await namesFor(await sessionOf("automation", named.id)), []);
  });

  test("a server whose headers no longer open still turns off, and says why it can't connect", async () => {
    await db
      .update(mcpServer)
      .set({ secrets: "$ba$1$not-a-sealed-secret" })
      .where(eq(mcpServer.name, "notes"));

    const { check, server } = await updateMcpServer(fixture.workspace, {
      enabled: false,
      server: "notes",
    });

    assert.equal(server.enabled, false);
    assert.deepEqual(check, {
      message: "Its headers can't be opened: enter them again.",
      ok: false,
    });
    await updateMcpServer(fixture.workspace, { enabled: true, server: "notes" });
  });

  test("a removed server is gone from every session", async () => {
    assert.equal(await deleteMcpServer(fixture.workspace, "notes"), true);
    assert.equal(await deleteMcpServer(fixture.workspace, "notes"), false);
    assert.deepEqual(await namesFor(await sessionOf("thread")), []);
  });
});
