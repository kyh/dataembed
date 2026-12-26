import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { call, getRouter, Procedure } from "@orpc/server";
import { contract } from "@repo/contract";
import { getAccess, opensToVisitors } from "@repo/contract/access";
import { runInOrder } from "@repo/contract/run-in-order";
import type { StartThreadInput } from "@repo/contract/thread/thread-schema";
import {
  pageHref,
  PUBLIC_DEMO_PATH,
  PUBLIC_DEMO_SLUG,
} from "@repo/contract/workspace/workspace-paths";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { aiSpend } from "@repo/db/drizzle-schema";
import { workspaces } from "@repo/db/drizzle-schema-auth";

import { findAgentTool, VISITOR_TOOLS } from "../agent-tools/registry.ts";
import { PUBLIC_DEMO_DAILY_BUDGET_CENTS } from "../agent/budgets.ts";
import {
  agentToolsOffered,
  budgetSpent,
  runAgentTool,
  sessionConnections,
  sessionContext,
  sessionFansOut,
  sessionReachesOut,
} from "../agent/eve-agent.ts";
import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import type { ORPCContext } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { agentSessionRow, fakeEveRuntime } from "../testing/agent-sessions.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { eveAuthOf } from "../testing/fake-agent-platform.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { fromTestClient } from "../testing/test-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture.ts";
import { sendVisitorMessage, startVisitorThread } from "../thread/visitor-threads.ts";
import { visitorWorkspace } from "../workspace/workspace-context.ts";
import { dropDemo } from "./demo-database.ts";
import { PUBLIC_DEMO_OUT_OF_BUDGET } from "./public-demo-spend.ts";
import { publicDemoWorkspaceId } from "./public-demo-workspace.ts";
import { refreshPublicDemo } from "./public-demo.ts";

const workspace = PUBLIC_DEMO_SLUG;

const schemaOf = async (workspaceId: string) => {
  const source = await db.query.dataSources.findFirst({ where: { workspaceId } });
  const [schema] = source?.schemas ?? [];
  assert.ok(schema !== undefined, "the public demo has a schema of its own");

  return schema;
};

const outdate = async (workspaceId: string) => {
  await db
    .update(workspaces)
    .set({ metadata: JSON.stringify({ publicDemo: "an older demo" }) })
    .where(eq(workspaces.id, workspaceId));
};

const builtId = async () => {
  const id = await publicDemoWorkspaceId();
  assert.ok(id !== null, "the public demo is built");

  return id;
};

const headersWith = (cookie: string | null) => {
  const headers = fromTestClient();

  if (cookie !== null) {
    headers.set("cookie", cookie);
  }

  return headers;
};

const callOf = (cookie: string | null, visited: ReturnType<typeof visitorWorkspace>) => ({
  headers: headersWith(cookie),
  resHeaders: new Headers(),
  workspace: visited,
});

const clientOf = (cookie: string | null) =>
  routerClientFor({ kind: "anonymous" }, headersWith(cookie));

const authOf = async (threadId: string) => {
  const row = await agentSessionRow(threadId);
  assert.ok(row);

  return eveAuthOf({ ...row, agentSessionId: row.id });
};

const toolNamed = (name: string) => {
  const tool = findAgentTool(name);
  assert.ok(tool, name);

  return tool;
};

describe("the public demo", { skip: dbSuiteSkip }, () => {
  const visitor = routerClientFor({ kind: "anonymous" });
  const eve = fakeEveRuntime();
  const schemas: string[] = [];
  let owner: TestWorkspace;

  const ask = async (input: Omit<StartThreadInput, "workspace">, cookie: string | null = null) => {
    const asking = callOf(cookie, visitorWorkspace(await builtId()));
    const { thread } = await startVisitorThread(eve.runtime, asking, input);
    const [set = ""] = asking.resHeaders.getSetCookie();
    const [own = ""] = set.split(";");
    assert.match(set, /HttpOnly/u);

    return { cookie: own, threadId: thread.id };
  };

  before(async () => {
    owner = await createTestWorkspace();
    await connectSalesDemo(owner.workspaceId);
    assert.equal(await refreshPublicDemo(), "built");
    schemas.push(await schemaOf(await builtId()));
  });

  after(async () => {
    await db.delete(workspaces).where(eq(workspaces.slug, workspace));
    await Promise.all(
      schemas.map(async (schema) => {
        await dropDemo(schema);
      }),
    );
    await owner.remove();
    await closeTestPools();
  });

  test("answers someone with no account: its page, objects and records", async () => {
    const summary = await visitor.workspaces.get({ workspace });
    assert.equal(summary.workspace.role, "visitor");
    const { objects } = await visitor.objects.list({ workspace });
    assert.deepEqual(objects.map(({ slug }) => slug).toSorted(), ["agencies", "requests"]);

    const { plugin } = await visitor.plugins.get({ pluginId: "ws-city-requests", workspace });
    assert.ok(plugin.origin === "workspace");
    assert.deepEqual(
      plugin.pages.map(({ id }) => pageHref(workspace, plugin.id, id)),
      [PUBLIC_DEMO_PATH],
    );

    const { records } = await visitor.records.list({ limit: 2, object: "requests", workspace });
    assert.equal(records.length, 2);
  });

  test("shows a visitor no panel that only members may use", async () => {
    const shell = await visitor.layouts.get({ surface: "shell", workspace });
    const record = await visitor.layouts.get({ object: "requests", surface: "record", workspace });

    const panels = [shell, record].flatMap(({ layout }) =>
      layout.places.flatMap(({ sections }) => sections.map(({ id }) => id)),
    );

    assert.deepEqual(panels.toSorted(), [
      "copilot/dock",
      "core-nav/objects",
      "core-nav/pages",
      "core-record/fields",
      "core-record/related",
    ]);
  });

  test("answers someone signed in the same, as a visitor", async () => {
    const summary = await sessionClientFor(owner.userId).workspaces.get({ workspace });
    assert.equal(summary.workspace.role, "visitor");
  });

  test("refuses every other procedure to someone with no account", async () => {
    const context: ORPCContext = {
      headers: fromTestClient(),
      principal: { kind: "anonymous" },
    };

    const refused = Object.entries(contract).flatMap(([namespace, procedures]) =>
      Object.keys(procedures).flatMap((name) => {
        const procedure = getRouter(appRouter, [namespace, name]);
        assert.ok(procedure instanceof Procedure, `${namespace}.${name} is served`);
        const access = getAccess(procedure);
        assert.ok(access, `${namespace}.${name} declares its access`);

        return access.callers === "anyone" || opensToVisitors(access) ? [] : [procedure];
      }),
    );

    assert.ok(refused.length > 50, "most of the API is closed to a visitor");

    await runInOrder(refused, async (procedure) => {
      await assert.rejects(call(procedure, { workspace }, { context }), hasCode("UNAUTHORIZED"));
    });
  });

  test("opens no other workspace", async () => {
    await assert.rejects(visitor.objects.list({ workspace: owner.slug }), hasCode("UNAUTHORIZED"));

    const theirs = await sessionClientFor(owner.userId).objects.list({ workspace: owner.slug });
    const [object] = theirs.objects;
    assert.ok(object);

    await assert.rejects(
      visitor.records.list({ object: object.id, workspace }),
      hasCode("NOT_FOUND"),
      "another workspace's object, named by its id in the public demo",
    );
  });

  test("runs none of a visitor's SQL", async () => {
    await assert.rejects(
      visitor.records.list({
        filter: { conditions: [{ sql: "pg_sleep(1) IS NULL" }], join: "and" },
        object: "requests",
        workspace,
      }),
      hasCode("FORBIDDEN"),
    );
  });

  test("is not open to another workspace's key", async () => {
    const { token } = await insertTestKey(owner, "read");
    const authenticated = await authenticateApiKey(token);
    assert.ok(authenticated.ok);

    await assert.rejects(
      routerClientFor({ key: authenticated.key, kind: "api_key" }).objects.list({ workspace }),
      (error: Error) => hasCode("FORBIDDEN")(error) || hasCode("NOT_FOUND")(error),
    );
  });

  test("keeps a visitor's copilot threads to the browser that started them", async () => {
    const asked = await ask({ message: "Which borough has the most noise complaints?" });
    const own = await clientOf(asked.cookie).threads.list({ workspace });

    assert.deepEqual(
      own.threads.map(({ id }) => id),
      [asked.threadId],
    );

    const row = await agentSessionRow(asked.threadId);
    assert.equal(row?.budgetCents, 50);

    await runInOrder([null, "de_visitor=forged"], async (cookie) => {
      const stranger = clientOf(cookie);
      const listed = await stranger.threads.list({ workspace });
      assert.deepEqual(listed.threads, []);

      await assert.rejects(
        stranger.threads.get({ threadId: asked.threadId, workspace }),
        hasCode("NOT_FOUND"),
      );
    });

    const other = await ask({ message: "And the least?" });
    await assert.rejects(
      clientOf(other.cookie).threads.get({ threadId: asked.threadId, workspace }),
      hasCode("NOT_FOUND"),
    );

    const again = await ask({ message: "What about today?" }, asked.cookie);
    const { threads } = await clientOf(again.cookie).threads.list({ workspace });
    assert.equal(threads.length, 2, "a browser that asks again keeps its earlier threads");
  });

  test("gives a visitor's copilot the visitor's reads, and nothing else", async () => {
    const { threadId } = await ask({ message: "How many requests are open?" });
    const auth = await authOf(threadId);
    const offered = await agentToolsOffered(auth);

    assert.deepEqual(
      offered,
      VISITOR_TOOLS.map(({ name }) => ({ listed: true, name })),
    );
    assert.ok(offered.some(({ name }) => name === "records_aggregate"));

    const listed = await runAgentTool(auth, toolNamed("records_list"), {
      limit: 1,
      object: "requests",
    });

    assert.equal(listed.kind, "ran", listed.text);
    assert.match(listed.text, new RegExp(`/${workspace}/`, "u"), "and links to the demo's records");
    const described = await runAgentTool(auth, toolNamed("workspaces_describe"), {});
    assert.equal(described.kind, "ran", described.text);

    const refused = await runAgentTool(auth, toolNamed("records_create"), {
      object: "requests",
      values: {},
    });

    assert.equal(refused.kind, "failed");

    assert.equal(await sessionReachesOut(auth), false);
    assert.equal(await sessionFansOut(auth), false);
    assert.deepEqual(await sessionConnections(auth), []);
    assert.match(await sessionContext(auth), /public demo/u);
  });

  test("takes no message a visitor could run up a bill with", async () => {
    await assert.rejects(ask({ message: "a".repeat(2001) }), hasCode("BAD_REQUEST"));
    await assert.rejects(
      sendVisitorMessage(eve.runtime, callOf(null, visitorWorkspace(await builtId())), {
        message: "Hi",
        threadId: "00000000-0000-4000-8000-000000000000",
      }),
      hasCode("NOT_FOUND"),
    );
  });

  test("stops its copilot for everyone at the day's budget, which a rebuild doesn't renew", async () => {
    const { threadId } = await ask({ message: "Which agency is slowest?" });
    const auth = await authOf(threadId);
    assert.equal(await budgetSpent(auth, 0), false);

    await db.insert(aiSpend).values({
      agentSessionId: threadId,
      cents: PUBLIC_DEMO_DAILY_BUDGET_CENTS,
      feature: "thread",
      recordedAt: new Date(Date.now() - 48 * 3_600_000),
      workspaceId: await builtId(),
    });
    assert.equal(await budgetSpent(auth, 0), false, "an earlier day's spend is behind it");

    await db.insert(aiSpend).values({
      agentSessionId: threadId,
      cents: PUBLIC_DEMO_DAILY_BUDGET_CENTS,
      feature: "thread",
      workspaceId: await builtId(),
    });

    assert.equal(await budgetSpent(auth, 0), true, "a turn at work stops");
    await assert.rejects(ask({ message: "One more?" }), { message: PUBLIC_DEMO_OUT_OF_BUDGET });

    await outdate(await builtId());
    assert.equal(await refreshPublicDemo(), "built");
    schemas.push(await schemaOf(await builtId()));
    await assert.rejects(ask({ message: "And now?" }), { message: PUBLIC_DEMO_OUT_OF_BUDGET });
  });

  test("stays while it is current, and is built again and swapped once what it ships changes", async () => {
    const first = await builtId();
    assert.equal(await refreshPublicDemo(), "current");
    assert.equal(await builtId(), first);

    await outdate(first);
    assert.equal(await refreshPublicDemo(), "built");
    const second = await builtId();
    schemas.push(await schemaOf(second));
    assert.notEqual(second, first);
    const { records } = await visitor.records.list({ limit: 1, object: "requests", workspace });
    assert.equal(records.length, 1);
  });

  test("two rebuilds at once build one", async () => {
    await outdate(await builtId());
    const outcomes = await Promise.all([refreshPublicDemo(), refreshPublicDemo()]);
    schemas.push(await schemaOf(await builtId()));
    assert.deepEqual(outcomes.toSorted(), ["building", "built"]);
  });

  test("never opens nor replaces a workspace a person has under its address", async () => {
    const id = await builtId();
    await db.update(workspaces).set({ metadata: null }).where(eq(workspaces.id, id));

    try {
      assert.equal(await publicDemoWorkspaceId(), null);
      await assert.rejects(visitor.objects.list({ workspace }), hasCode("UNAUTHORIZED"));
      await assert.rejects(refreshPublicDemo());
      const kept = await db.query.workspaces.findFirst({ where: { id } });
      assert.equal(kept?.slug, workspace);
    } finally {
      await outdate(id);
    }
  });
});
