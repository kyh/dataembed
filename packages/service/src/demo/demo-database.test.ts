import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { runInOrder } from "@repo/contract/run-in-order";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";
import postgres from "postgres";
import { z } from "zod";

import {
  connectDemo,
  disconnectDataSource,
  getDataSource,
  listDataSources,
  listSourceTables,
  syncDataSourceRef,
  updateConnection,
  updateDataSource,
} from "../data-source/data-sources.ts";
import { env } from "../env.ts";
import { listObjects } from "../object/object-list.ts";
import { getObject } from "../object/objects.ts";
import { setPluginEnabled } from "../plugin/plugins.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { listWorkspacePlugins } from "../plugin/workspace-plugins.ts";
import { listRecords } from "../record/record-reads.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { deleteWorkspace } from "../workspace/workspaces.ts";
import { buildDemo, demoName, demoServerOf, dropDemo } from "./demo-database.ts";
import { buildDemoStatements, dropDemoStatements } from "./demo-sql.ts";

const demoTemplate = z.object({
  plugins: z.array(z.object({ id: z.string() })),
  views: z.array(z.object({ name: z.string() })).optional(),
});

describe("where a demo's role signs in", () => {
  const url = "postgresql://postgres.abc:pw@pooler.example.com:6543/postgres";

  test("TLS as postgres.js reads sslmode: none unless asked, checked only for verify-full", () => {
    assert.equal(demoServerOf(url).sslMode, "disable");
    assert.equal(demoServerOf(`${url}?sslmode=disable`).sslMode, "disable");
    assert.equal(demoServerOf(`${url}?sslmode=require`).sslMode, "require");
    assert.equal(demoServerOf(`${url}?sslmode=verify-full`).sslMode, "verify-full");
  });

  test("a pooler's tenant suffix carries over to the role; the database defaults to postgres", () => {
    assert.equal(demoServerOf(url).tenant, ".abc");
    const server = demoServerOf("postgresql://app:p%40ss@[::1]/");
    assert.deepEqual(
      [server.tenant, server.host, server.port, server.database],
      ["", "::1", 5432, "postgres"],
    );
  });
});

describe("a demo's statements", () => {
  const name = demoName("workspace", "sales");
  const build = { builtAt: new Date(0), database: "demos", name, password: "a".repeat(43) };

  test("inline only a demo's name and a base64url password", () => {
    assert.throws(
      () => buildDemoStatements({ ...build, name: 'demo_"; DROP', sql: "" }),
      /not a demo name/u,
    );
    assert.throws(
      () => buildDemoStatements({ ...build, password: "x' OR '1", sql: "" }),
      /base64url/u,
    );
    assert.throws(() => dropDemoStatements("public", new Date()), /not a demo name/u);
  });

  test("wait for the demo's lock, then run its SQL as its role on its schema, and analyze it", () => {
    const statements = buildDemoStatements({ ...build, sql: "SELECT 1" });
    assert.match(statements[1] ?? "", /pg_advisory_xact_lock/u);
    assert.deepEqual(statements.slice(-5, -2), [
      `SET LOCAL ROLE "${name}"`,
      `SET LOCAL search_path = "${name}"`,
      "SELECT 1",
    ]);
    const [analyze, reset] = statements.slice(-2);
    assert.match(analyze ?? "", /EXECUTE format\('ANALYZE %I\.%I'/u);
    assert.ok(
      analyze?.includes(`WHERE schemaname = E'${name}'`) === true,
      "only the demo's own tables",
    );
    assert.equal(reset, "RESET ROLE");
  });
});

const dropped = async (admin: postgres.Sql, name: string) => {
  const [left] = await admin`SELECT to_regnamespace(${name})::text AS schema,
    (SELECT count(*)::int FROM pg_roles WHERE rolname = ${name}) AS roles`;

  return left?.schema === null && left.roles === 0;
};

const assertTemplate = async (workspace: TestWorkspace["workspace"]) => {
  const { objects: listed } = await listObjects(workspace);
  assert.deepEqual(
    listed.map((object) => [object.slug, object.icon]),
    [
      ["companies", "building-2"],
      ["people", "user"],
      ["deals", "handshake"],
    ],
  );
  const deals = await getObject(workspace, "deals");
  assert.deepEqual(
    deals.views.map((view) => view.name),
    ["All deals", "Pipeline"],
  );
  const stage = deals.fields.find((field) => field.slug === "stage");
  assert.deepEqual(
    stage?.config.options?.map((option) => option.label),
    ["Lead", "Qualified", "Proposal", "Won", "Lost"],
  );
};

describe("demos in our own database", { skip: dbSuiteSkip }, () => {
  const ownUrl = env.POSTGRES_URL ?? "postgresql://unset";
  const server = demoServerOf(ownUrl);
  const ownLogin = new URL(ownUrl);

  const ownAdmin = {
    password: decodeURIComponent(ownLogin.password),
    username: decodeURIComponent(ownLogin.username),
  };

  const loginAs = (username: string, password: string) =>
    postgres({
      database: server.database,
      host: server.host,
      max: 1,
      onnotice: () => {},
      password,
      port: server.port,
      username,
    });

  after(closeTestPools);

  test("connectDemo gives a workspace its own Sales demo, with its template, once", async () => {
    const owner = await createTestWorkspace();

    try {
      const { dataSource } = await connectDemo(owner.workspace, "demos/sales");
      assert.equal(dataSource.health.state, "ok", JSON.stringify(dataSource.health));
      assert.deepEqual(
        [dataSource.name, dataSource.accessMode, dataSource.schemas],
        ["Sales demo", "read_write", [demoName(owner.workspaceId, "sales")]],
      );
      assert.ok(dataSource.demo);
      await assertTemplate(owner.workspace);
      const { objects: listedObjects } = await listObjects(owner.workspace);
      assert.deepEqual(
        listedObjects.map((object) => object.approxRecords),
        [20, 40, 36],
        "home's cards have a row estimate to show",
      );

      const pages = await Promise.all(
        ["companies", "people", "deals"].map(
          async (object) => await listRecords(owner.workspace, { limit: 1, object }),
        ),
      );

      assert.deepEqual(
        pages.map((page) => page.total?.count),
        [20, 40, 36],
      );
      const completed = await listSourceTables(owner.workspace, dataSource.id);
      assert.deepEqual(
        [completed.defaultSchema, completed.tables.map((table) => table.name)],
        [demoName(owner.workspaceId, "sales"), ["companies", "deals", "people"]],
        "the SQL console names its tables unqualified, as its role reads them",
      );
      const again = await connectDemo(owner.workspace, "demos/sales");
      assert.equal(again.dataSource.id, dataSource.id);
      await assert.rejects(
        connectDemo(owner.workspace, "demos/dealflow"),
        hasCode("CONFLICT", /already has the Sales demo/u),
      );
      const listed = await listDataSources(owner.workspace);
      assert.deepEqual(
        listed.demos.map(({ id }) => id),
        ["demos/support-desk", "demos/order-ops", "demos/sales", "demos/dealflow"],
      );
      const inList = listed.dataSources.find((source) => source.id === dataSource.id);
      const got = await getDataSource(owner.workspace, dataSource.id);
      assert.deepEqual(
        [dataSource.connection, inList?.connection, got.dataSource.connection],
        [null, null, null],
      );
    } finally {
      await owner.remove();
    }
  });

  test("a demo whose board is turned off says so, and is set up once it's on", async () => {
    const owner = await createTestWorkspace();
    const kanban = { pluginId: "kanban" };

    try {
      await setPluginEnabled(owner.workspace, { ...kanban, enabled: false });
      const { dataSource } = await connectDemo(owner.workspace, "demos/sales");
      assert.ok(dataSource.health.state === "sync_failed", JSON.stringify(dataSource.health));
      assert.match(dataSource.health.message, /\(kanban\) is turned off/u);

      await setPluginEnabled(owner.workspace, { ...kanban, enabled: true });
      await syncDataSourceRef(owner.workspace, dataSource.id);
      await assertTemplate(owner.workspace);
    } finally {
      await owner.remove();
    }
  });

  test("every demo builds, and its template installs over its own tables", async () => {
    const others = getPluginRegistry().demos.filter(({ id }) => id !== "demos/sales");

    await runInOrder(others, async ({ binding, declaration, id }) => {
      const owner = await createTestWorkspace();

      try {
        const { dataSource } = await connectDemo(owner.workspace, id);
        assert.equal(dataSource.health.state, "ok", `${id}: ${JSON.stringify(dataSource.health)}`);
        const { objects: listed } = await listObjects(owner.workspace);
        assert.deepEqual(
          listed.map((object) => object.sourceTable).toSorted(),
          declaration.tables.toSorted(),
          id,
        );
        const setup = demoTemplate.parse(binding.template.document);

        const shown = await Promise.all(
          listed.map(async (object) => await getObject(owner.workspace, object.slug)),
        );

        const names = new Set(shown.flatMap((object) => object.views.map((view) => view.name)));

        assert.ok(
          (setup.views ?? []).every((view) => names.has(view.name)),
          `${id}: its views are there`,
        );
        const plugins = await listWorkspacePlugins(owner.workspace);

        assert.ok(
          setup.plugins.every(({ id: pluginId }) =>
            plugins.some((plugin) => plugin.id === pluginId),
          ),
          `${id}: its plugin is installed`,
        );
      } finally {
        await owner.remove();
      }
    });
  });

  test("a demo whose tables weren't read is set up by the first sync that reads them, once", async () => {
    const owner = await createTestWorkspace();

    try {
      const { dataSource } = await connectDemo(owner.workspace, "demos/sales");
      await db.delete(objects).where(eq(objects.dataSourceId, dataSource.id));
      await Promise.all([
        syncDataSourceRef(owner.workspace, dataSource.id),
        syncDataSourceRef(owner.workspace, dataSource.id),
      ]);
      await syncDataSourceRef(owner.workspace, dataSource.id);
      await assertTemplate(owner.workspace);
    } finally {
      await owner.remove();
    }
  });

  test("a demo's role reaches its own schema alone, not our tables, and a rebuild brings it back as built", async () => {
    const [mine, theirs] = [randomUUID(), randomUUID()];
    const sql = "CREATE TABLE notes (id int PRIMARY KEY)";
    const own = await buildDemo(mine, "notes", sql);
    await buildDemo(theirs, "notes", sql);
    const session = loginAs(own.connection.username, own.password);

    try {
      const [schemas] = await session`SELECT current_schemas(false) AS names`;
      assert.deepEqual(schemas?.names, [own.schema]);
      await session.unsafe("INSERT INTO notes VALUES (1)");
      await assert.rejects(session.unsafe(`SELECT * FROM "${demoName(theirs, "notes")}".notes`), {
        code: "42501",
      });
      await assert.rejects(session.unsafe("SELECT * FROM public.users"), { code: "42501" });
      await assert.rejects(session.unsafe("CREATE TABLE public.mine (id int)"), { code: "42501" });
      await assert.rejects(session.unsafe("CREATE TEMP TABLE mine (id int)"), { code: "42501" });
      const [role] = await session`SELECT rolconnlimit FROM pg_roles WHERE rolname = current_user`;
      assert.equal(role?.rolconnlimit, 4);
      await buildDemo(mine, "notes", sql);
      const [count] = await session`SELECT count(*)::int AS n FROM notes`;
      assert.equal(count?.n, 0);
    } finally {
      await session.end({ timeout: 1 });
      await dropDemo(demoName(mine, "notes"));
      await dropDemo(demoName(theirs, "notes"));
    }
  });

  test("a demo's settings can't be changed; deleting it drops its schema and role", async () => {
    const owner = await createTestWorkspace();
    const name = demoName(owner.workspaceId, "sales");
    const admin = loginAs(ownAdmin.username, ownAdmin.password);

    try {
      const { dataSource } = await connectDemo(owner.workspace, "demos/sales");
      const refused = hasCode("BAD_REQUEST", /managed by dataembed/u);
      await assert.rejects(
        updateDataSource(owner.workspace, { dataSource: dataSource.id, name: "Mine" }),
        refused,
      );
      await assert.rejects(
        updateConnection(owner.workspace, {
          accessMode: "read_only",
          bridge: null,
          connection: {
            ca: null,
            database: server.database,
            host: server.host,
            password: "elsewhere",
            port: server.port,
            sslMode: "disable",
            username: "someone",
          },
          dataSource: dataSource.id,
        }),
        refused,
      );
      await disconnectDataSource(owner.workspace, dataSource.id);
      await until(async () => await dropped(admin, name), "the demo's schema and role are dropped");
    } finally {
      await admin.end({ timeout: 1 });
      await owner.remove();
    }
  });

  test("deleting the workspace drops its demo's schema and role", async () => {
    const owner = await createTestWorkspace("Demod");
    const admin = loginAs(ownAdmin.username, ownAdmin.password);

    try {
      await connectDemo(owner.workspace, "demos/sales");
      await deleteWorkspace(owner.workspace, "Demod's workspace");
      await until(
        async () => await dropped(admin, demoName(owner.workspaceId, "sales")),
        "the demo's schema and role are dropped",
      );
    } finally {
      await admin.end({ timeout: 1 });
      await owner.remove();
    }
  });

  test("a test workspace's remove drops its demo's schema and role, as deleting it does", async () => {
    const owner = await createTestWorkspace();
    const admin = loginAs(ownAdmin.username, ownAdmin.password);

    try {
      await connectDemo(owner.workspace, "demos/sales");
      await owner.remove();
      assert.equal(await dropped(admin, demoName(owner.workspaceId, "sales")), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropDemo(demoName(owner.workspaceId, "sales"));
    }
  });

  test("two racing connectDemo calls leave one demo that deleting drops, though both built it", async () => {
    const owner = await createTestWorkspace();
    const name = demoName(owner.workspaceId, "sales");
    const admin = loginAs(ownAdmin.username, ownAdmin.password);
    const holder = loginAs(ownAdmin.username, ownAdmin.password);

    try {
      const raced = await holder.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${name}))`;

        const waiting = (count: number) => async () => {
          const [locks] = await tx`SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted`;

          return locks?.n === count;
        };

        const first = connectDemo(owner.workspace, "demos/sales");
        await until(waiting(1), "the first build waits for the demo's lock");
        const second = connectDemo(owner.workspace, "demos/sales");
        await until(waiting(2), "the second build, which found no demo, waits too");

        return { first, second };
      });

      const [first, second] = await Promise.all([raced.first, raced.second]);
      assert.equal(first.dataSource.id, second.dataSource.id);
      await disconnectDataSource(owner.workspace, first.dataSource.id);
      await until(
        async () => await dropped(admin, name),
        "the rebuilt demo's schema and role are dropped",
      );
    } finally {
      await holder.end({ timeout: 1 });
      await admin.end({ timeout: 1 });
      await dropDemo(demoName(owner.workspaceId, "sales"));
      await owner.remove();
    }
  });

  test("a drop for a deleted demo leaves the one built since", async () => {
    const workspaceId = randomUUID();
    const name = demoName(workspaceId, "sales");
    const admin = loginAs(ownAdmin.username, ownAdmin.password);

    try {
      const deletedAt = new Date(Date.now() - 1000);
      await buildDemo(workspaceId, "sales", "CREATE TABLE notes (id int PRIMARY KEY)");
      await dropDemo(name, deletedAt);
      assert.equal(await dropped(admin, name), false);
      await dropDemo(name);
      assert.equal(await dropped(admin, name), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropDemo(name);
    }
  });
});
