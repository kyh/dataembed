import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";
import postgres from "postgres";

import {
  connectSample,
  disconnectDataSource,
  getDataSource,
  listDataSources,
  listSourceTables,
  syncDataSourceRef,
  updateConnection,
  updateDataSource,
} from "../data-source/data-sources.ts";
import { env } from "../env.ts";
import { getObject, listObjects } from "../object/objects.ts";
import { listRecords } from "../record/records.ts";
import { sampleSuiteSkip } from "../testing/db-suite.ts";
import { hasCode } from "../testing/errors.ts";
import { until } from "../testing/timing.ts";
import type { TestWorkspace } from "../testing/workspace.fixture.ts";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture.ts";
import { deleteWorkspace } from "../workspace/workspaces.ts";
import { buildSample, dropSample, sampleName, sampleServerOf } from "./sample-database.ts";
import { buildSampleStatements, dropSampleStatements } from "./sample-sql.ts";

describe("the sample server's URL", () => {
  const url = "postgresql://postgres.abc:pw@db.example.com:6543/postgres";

  test("TLS is as its sslmode says, else verify-full with a CA and off without one", () => {
    assert.equal(sampleServerOf(url, null).connection.sslMode, "disable");
    assert.equal(sampleServerOf(url, "CA").connection.sslMode, "verify-full");
    assert.equal(sampleServerOf(`${url}?sslmode=require`, null).connection.sslMode, "verify-full");
    assert.equal(sampleServerOf(`${url}?sslmode=disable`, "CA").connection.sslMode, "disable");
  });

  test("the admin logs in as written, to the server's postgres database by default", () => {
    const server = sampleServerOf("postgresql://ops.admin:p%40ss@[::1]/", null);
    assert.deepEqual(
      [server.admin, server.connection.host, server.connection.port, server.connection.database],
      [{ password: "p@ss", username: "ops.admin" }, "::1", 5432, "postgres"],
    );
  });
});

describe("a sample's statements", () => {
  const name = sampleName("workspace");
  const build = { builtAt: new Date(0), database: "samples", name, password: "a".repeat(43) };

  test("inline only a sample's name and a base64url password", () => {
    assert.throws(
      () => buildSampleStatements({ ...build, name: 'sample_"; DROP', sql: "" }),
      /not a sample name/u,
    );
    assert.throws(
      () => buildSampleStatements({ ...build, password: "x' OR '1", sql: "" }),
      /base64url/u,
    );
    assert.throws(() => dropSampleStatements("public", new Date()), /not a sample name/u);
  });

  test("wait for the sample's lock, run its SQL as its owner on its schema, analyze it, then grant its rows", () => {
    const statements = buildSampleStatements({ ...build, sql: "SELECT 1" });
    assert.match(statements[1] ?? "", /pg_advisory_xact_lock/u);
    assert.ok(statements.includes(`CREATE SCHEMA "${name}" AUTHORIZATION "${name}_owner"`));
    assert.deepEqual(statements.slice(-8, -5), [
      `SET LOCAL ROLE "${name}_owner"`,
      `SET LOCAL search_path = "${name}"`,
      "SELECT 1",
    ]);
    assert.deepEqual(statements.slice(-4, -1), [
      `GRANT USAGE ON SCHEMA "${name}" TO "${name}"`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${name}" TO "${name}"`,
      `GRANT USAGE ON ALL SEQUENCES IN SCHEMA "${name}" TO "${name}"`,
    ]);
    const analyze = statements.at(-5);
    const reset = statements.at(-1);
    assert.match(analyze ?? "", /EXECUTE format\('ANALYZE %I\.%I'/u);
    assert.ok(
      analyze?.includes(`WHERE schemaname = E'${name}'`) === true,
      "only the sample's own tables",
    );
    assert.equal(reset, "RESET ROLE");
  });
});

const dropped = async (admin: postgres.Sql, name: string) => {
  const [left] = await admin`SELECT to_regnamespace(${name})::text AS schema,
    (SELECT count(*)::int FROM pg_roles WHERE rolname IN (${name}, ${`${name}_owner`})) AS roles`;

  return left?.schema === null && left.roles === 0;
};

const assertPresets = async (workspace: TestWorkspace["workspace"]) => {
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

describe("samples on the sample server", { skip: sampleSuiteSkip }, () => {
  const server = sampleServerOf(env.SAMPLE_DATABASE_URL ?? "postgresql://unset", null);

  const loginAs = (username: string, password: string) =>
    postgres({
      database: server.connection.database,
      host: server.connection.host,
      max: 1,
      onnotice: () => {},
      password,
      port: server.connection.port,
      username,
    });

  after(closeTestPools);

  test("connectSample gives a workspace its own Sales sample, with its presets, once", async () => {
    const owner = await createTestWorkspace();

    try {
      const { dataSource } = await connectSample(owner.workspace);
      assert.equal(dataSource.health.state, "ok", JSON.stringify(dataSource.health));
      assert.deepEqual(
        [dataSource.name, dataSource.accessMode, dataSource.schemas],
        ["Sales sample", "read_write", [sampleName(owner.workspaceId)]],
      );
      assert.ok(dataSource.sample);
      await assertPresets(owner.workspace);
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
        [sampleName(owner.workspaceId), ["companies", "deals", "people"]],
        "the SQL console names its tables unqualified, as its role reads them",
      );
      const again = await connectSample(owner.workspace);
      assert.equal(again.dataSource.id, dataSource.id);
      const listed = await listDataSources(owner.workspace);
      assert.deepEqual(listed.sample, { available: true });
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

  test("a sample whose tables weren't read is set up by the first sync that reads them, once", async () => {
    const owner = await createTestWorkspace();

    try {
      const { dataSource } = await connectSample(owner.workspace);
      await db.delete(objects).where(eq(objects.dataSourceId, dataSource.id));
      await Promise.all([
        syncDataSourceRef(owner.workspace, dataSource.id),
        syncDataSourceRef(owner.workspace, dataSource.id),
      ]);
      await syncDataSourceRef(owner.workspace, dataSource.id);
      await assertPresets(owner.workspace);
    } finally {
      await owner.remove();
    }
  });

  test("a sample's role reaches its own schema alone, and a rebuild brings it back as built", async () => {
    const [mine, theirs] = [randomUUID(), randomUUID()];
    const sql = "CREATE TABLE notes (id int PRIMARY KEY)";
    const own = await buildSample(mine, sql);
    await buildSample(theirs, sql);
    const session = loginAs(own.connection.username, own.password);

    try {
      const [schemas] = await session`SELECT current_schemas(false) AS names`;
      assert.deepEqual(schemas?.names, [own.schema]);
      await session.unsafe("INSERT INTO notes VALUES (1)");
      await assert.rejects(session.unsafe(`SELECT * FROM "${sampleName(theirs)}".notes`), {
        code: "42501",
      });
      await assert.rejects(session.unsafe("CREATE TABLE public.mine (id int)"), { code: "42501" });
      await assert.rejects(session.unsafe("CREATE TEMP TABLE mine (id int)"), { code: "42501" });
      const [role] = await session`SELECT rolconnlimit FROM pg_roles WHERE rolname = current_user`;
      assert.equal(role?.rolconnlimit, 4);
      await buildSample(mine, sql);
      const [count] = await session`SELECT count(*)::int AS n FROM notes`;
      assert.equal(count?.n, 0);
    } finally {
      await session.end({ timeout: 1 });
      await dropSample(mine);
      await dropSample(theirs);
    }
  });

  test("a sample's settings can't be changed; deleting it drops its schema and role", async () => {
    const owner = await createTestWorkspace();
    const name = sampleName(owner.workspaceId);
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      const { dataSource } = await connectSample(owner.workspace);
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
            database: server.connection.database,
            host: server.connection.host,
            password: "elsewhere",
            port: server.connection.port,
            sslMode: "disable",
            username: "someone",
          },
          dataSource: dataSource.id,
        }),
        refused,
      );
      await disconnectDataSource(owner.workspace, dataSource.id);
      await until(
        async () => await dropped(admin, name),
        "the sample's schema and role are dropped",
      );
    } finally {
      await admin.end({ timeout: 1 });
      await owner.remove();
    }
  });

  test("deleting the workspace drops its sample's schema and role", async () => {
    const owner = await createTestWorkspace("Sampled");
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      await connectSample(owner.workspace);
      await deleteWorkspace(owner.workspace, "Sampled's workspace");
      await until(
        async () => await dropped(admin, sampleName(owner.workspaceId)),
        "the sample's schema and role are dropped",
      );
    } finally {
      await admin.end({ timeout: 1 });
      await owner.remove();
    }
  });

  test("a test workspace's remove drops its sample's schema and role, as deleting it does", async () => {
    const owner = await createTestWorkspace();
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      await connectSample(owner.workspace);
      await owner.remove();
      assert.equal(await dropped(admin, sampleName(owner.workspaceId)), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropSample(owner.workspaceId);
    }
  });

  test("two racing connectSample calls leave one sample that deleting drops, though both built it", async () => {
    const owner = await createTestWorkspace();
    const name = sampleName(owner.workspaceId);
    const admin = loginAs(server.admin.username, server.admin.password);
    const holder = loginAs(server.admin.username, server.admin.password);

    try {
      const raced = await holder.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${name}))`;

        const waiting = (count: number) => async () => {
          const [locks] = await tx`SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted`;

          return locks?.n === count;
        };

        const first = connectSample(owner.workspace);
        await until(waiting(1), "the first build waits for the sample's lock");
        const second = connectSample(owner.workspace);
        await until(waiting(2), "the second build, which found no sample, waits too");

        return { first, second };
      });

      const [first, second] = await Promise.all([raced.first, raced.second]);
      assert.equal(first.dataSource.id, second.dataSource.id);
      await disconnectDataSource(owner.workspace, first.dataSource.id);
      await until(
        async () => await dropped(admin, name),
        "the rebuilt sample's schema and role are dropped",
      );
    } finally {
      await holder.end({ timeout: 1 });
      await admin.end({ timeout: 1 });
      await dropSample(owner.workspaceId);
      await owner.remove();
    }
  });

  test("a drop for a deleted sample leaves the one built since", async () => {
    const workspaceId = randomUUID();
    const name = sampleName(workspaceId);
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      const deletedAt = new Date(Date.now() - 1000);
      await buildSample(workspaceId, "CREATE TABLE notes (id int PRIMARY KEY)");
      await dropSample(workspaceId, deletedAt);
      assert.equal(await dropped(admin, name), false);
      await dropSample(workspaceId);
      assert.equal(await dropped(admin, name), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropSample(workspaceId);
    }
  });
});
