import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq, inArray } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, mcpServers } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";

import { connectionHeaders, sessionConnections } from "../agent/eve-agent.ts";
import { createAutomation } from "../automation/automations.ts";
import { sealSecret } from "../crypto/secret-box.ts";
import { createWorkspacePlugin, resetWorkspacePlugin } from "../plugin/workspace-plugins.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { eveAuthOf } from "../testing/fake-agent-platform.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { fakeSession } from "../testing/session.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { addMember, closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import {
  createMcpServer,
  deleteMcpServer,
  listMcpServers,
  updateMcpServer,
} from "./mcp-servers.ts";

const UNREACHABLE = "http://127.0.0.1:9/mcp";

describe("workspace MCP servers", { skip: dbSuiteSkip }, () => {
  let fixture: TestWorkspace;
  let memberId = "";

  const sessionOf = async (
    kind: "automation" | "thread",
    automationId: string | null = null,
    profile: string | null = null,
  ) => {
    const [row] = await db
      .insert(agentSessions)
      .values({
        automationId,
        budgetCents: 100,
        kind,
        profile,
        scope: kind === "thread" ? null : "write",
        title: "A session",
        workspaceId: fixture.workspaceId,
        userId: fixture.userId,
      })
      .returning();

    assert.ok(row);

    return eveAuthOf({
      agentSessionId: row.id,
      eveSessionNumber: 1,
      workspaceId: fixture.workspaceId,
      userId: fixture.userId,
    });
  };

  const namesFor = async (auth: Awaited<ReturnType<typeof sessionOf>>) => {
    const servers = await sessionConnections(auth);

    return servers.map((server) => server.name);
  };

  before(async () => {
    fixture = await createTestWorkspace("Jo");
    memberId = await addMember(fixture.workspaceId, "member", "Mo");
  });

  after(async () => {
    await fixture.remove();
    await db.delete(users).where(inArray(users.id, [memberId]));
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
    const stored = await db.query.mcpServers.findFirst({ where: { id: server.id } });
    assert.ok(stored !== undefined && stored.secrets !== null);
    assert.doesNotMatch(stored.secrets, /sk_live_123/u);

    const auth = await sessionOf("thread");
    assert.deepEqual(await connectionHeaders(auth, server.id), {
      Authorization: "Bearer sk_live_123",
    });

    await assert.rejects(
      routerClientFor({
        kind: "user",
        session: fakeSession({ name: "Mo", userId: memberId }),
      }).mcpServers.create({
        allowedTools: [],
        description: "Mine.",
        headers: {},
        name: "mine",
        url: UNREACHABLE,
        workspace: fixture.slug,
      }),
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
      mcpServers: ["slack"],
      name: "Post wins",
      prompt: "Post won deals to Slack.",
      trigger: { every: "day", kind: "schedule" },
    });

    const { automation: bare } = await createAutomation(fixture.workspace, {
      mcpServers: [],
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

    await updateMcpServer(fixture.workspace, { enabled: false, mcpServer: "slack" });
    assert.deepEqual(await namesFor(thread), ["notes"]);
    assert.deepEqual(await namesFor(await sessionOf("automation", named.id)), []);
  });

  test("a profile narrows a session to the servers it names, and an automation's own list narrows it further", async () => {
    await updateMcpServer(fixture.workspace, { enabled: true, mcpServer: "slack" });

    await createWorkspacePlugin(fixture.workspace, {
      manifest: {
        description: "Profiles for the team.",
        icon: "list-checks",
        id: "ws-servers-profiles",
        name: "Desk",
        profiles: [
          { id: "notes-only", mcpServers: ["notes"], title: "Notes only" },
          { id: "anything", title: "Anything" },
        ],
      },
    });

    const narrowed = await sessionOf("thread", null, "ws-servers-profiles/notes-only");
    assert.deepEqual(await namesFor(narrowed), ["notes"]);
    assert.deepEqual(
      await namesFor(await sessionOf("thread", null, "ws-servers-profiles/anything")),
      ["notes", "slack"],
    );
    assert.deepEqual(
      await namesFor(await sessionOf("thread", null, "ws-servers-profiles/gone")),
      ["notes", "slack"],
      "a profile that is gone narrows nothing",
    );

    const servers = await listMcpServers(fixture.workspace);
    const slack = servers.find((one) => one.name === "slack");
    assert.ok(slack);
    await assert.rejects(connectionHeaders(narrowed, slack.id), /profile doesn't use/u);

    const { automation } = await createAutomation(fixture.workspace, {
      mcpServers: ["slack"],
      name: "Profiled",
      profile: "ws-servers-profiles/notes-only",
      prompt: "Post notes.",
      trigger: { every: "day", kind: "schedule" },
    });

    assert.equal(automation.profile, "ws-servers-profiles/notes-only");
    assert.deepEqual(
      await namesFor(await sessionOf("automation", automation.id, automation.profile)),
      [],
      "slack is its automation's, notes its profile's: neither both",
    );

    await assert.rejects(
      createAutomation(fixture.workspace, {
        mcpServers: [],
        name: "Lost",
        profile: "ws-servers-profiles/gone",
        prompt: "Tidy up.",
        trigger: { every: "day", kind: "schedule" },
      }),
      /No profile is named ws-servers-profiles\/gone/u,
    );

    await resetWorkspacePlugin(fixture.workspace, { pluginId: "ws-servers-profiles" });
    await updateMcpServer(fixture.workspace, { enabled: false, mcpServer: "slack" });
  });

  test("every header change moves a session's connection on, even two saved at once", async () => {
    const thread = await sessionOf("thread");

    const keyOfNotes = async () => {
      const servers = await sessionConnections(thread);

      return servers.find((server) => server.name === "notes")?.instanceKey;
    };

    const versionOfNotes = async () => {
      const stored = await db.query.mcpServers.findFirst({
        where: { name: "notes", workspaceId: fixture.workspaceId },
      });

      return stored?.secretVersion ?? -1;
    };

    const [key, version] = await Promise.all([keyOfNotes(), versionOfNotes()]);

    await Promise.all(
      ["Bearer sk_first", "Bearer sk_second"].map(
        async (Authorization) =>
          await updateMcpServer(fixture.workspace, {
            headers: { Authorization },
            mcpServer: "notes",
          }),
      ),
    );

    assert.equal(await versionOfNotes(), version + 2);
    const moved = await keyOfNotes();
    assert.notEqual(moved, key);

    await updateMcpServer(fixture.workspace, { description: "Notes.", mcpServer: "notes" });
    assert.equal(await keyOfNotes(), moved);
  });

  test("a server whose headers no longer open still turns off, and says why it can't connect", async () => {
    await db
      .update(mcpServers)
      .set({ secrets: await sealSecret("{}", "another server") })
      .where(eq(mcpServers.name, "notes"));

    const { check, server } = await updateMcpServer(fixture.workspace, {
      enabled: false,
      mcpServer: "notes",
    });

    assert.equal(server.enabled, false);
    assert.deepEqual(check, {
      message: "Its headers can't be opened: enter them again.",
      ok: false,
    });
    await updateMcpServer(fixture.workspace, { enabled: true, mcpServer: "notes" });
  });

  test("a removed server is gone from every session", async () => {
    assert.equal(await deleteMcpServer(fixture.workspace, "notes"), true);
    assert.equal(await deleteMcpServer(fixture.workspace, "notes"), false);
    assert.deepEqual(await namesFor(await sessionOf("thread")), []);
  });
});
