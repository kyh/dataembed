import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { call, getRouter, Procedure } from "@orpc/server";
import { contract } from "@repo/contract";
import { getAccess, opensToVisitors } from "@repo/contract/access";
import { runInOrder } from "@repo/contract/run-in-order";
import {
  pageHref,
  PUBLIC_DEMO_PATH,
  PUBLIC_DEMO_SLUG,
} from "@repo/contract/workspace/workspace-paths";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { workspaces } from "@repo/db/drizzle-schema-auth";

import { authenticateApiKey } from "../api-key/api-key-auth.ts";
import type { ORPCContext } from "../orpc-context.ts";
import { appRouter } from "../root-router.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { routerClientFor, sessionClientFor } from "../testing/router-client.ts";
import { fromTestClient } from "../testing/test-client.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import {
  closeTestPools,
  connectSalesDemo,
  createTestWorkspace,
  insertTestKey,
} from "../testing/workspace.fixture.ts";
import { dropDemo } from "./demo-database.ts";
import { publicDemoWorkspaceId, refreshPublicDemo } from "./public-demo.ts";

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

describe("the public demo", { skip: dbSuiteSkip }, () => {
  const visitor = routerClientFor({ kind: "anonymous" });
  const schemas: string[] = [];
  let owner: TestWorkspace;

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
