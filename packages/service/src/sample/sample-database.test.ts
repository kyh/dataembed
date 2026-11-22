import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject } from "@repo/db/drizzle-schema";
import postgres from "postgres";

import {
  createSample,
  deleteDataSource,
  getDataSource,
  listDataSources,
  syncDataSourceRef,
  updateConnection,
  updateDataSource,
} from "../data-source/data-sources";
import { getObject, listObjects, listSourceTables } from "../object/objects";
import { listRecords } from "../record/records";
import { deleteWorkspace } from "../workspace/team";
import { env } from "../env";
import { sampleSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { until } from "../testing/timing";
import type { TestWorkspace } from "../testing/workspace.fixture";
import { closeTestPools, createTestWorkspace } from "../testing/workspace.fixture";
import { buildSample, dropSample, sampleName, sampleServerOf } from "./sample-database";
import { buildSampleStatements, dropSampleStatements } from "./sample-sql";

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

  test("wait for the sample's lock, then run its SQL as its role on its schema, and analyze it", () => {
    const statements = buildSampleStatements({ ...build, sql: "SELECT 1" });
    assert.match(statements[1] ?? "", /pg_advisory_xact_lock/u);
    assert.deepEqual(statements.slice(-5, -2), [
      `SET LOCAL ROLE "${name}"`,
      `SET LOCAL search_path = "${name}"`,
      "SELECT 1",
    ]);
    const [analyze, reset] = statements.slice(-2);
    assert.match(analyze ?? "", /EXECUTE format\('ANALYZE %I\.%I'/u);
    assert.ok(analyze?.includes(`WHERE schemaname = E'${name}'`), "only the sample's own tables");
    assert.equal(reset, "RESET ROLE");
  });
});

const dropped = async (admin: postgres.Sql, name: string) => {
  const [left] = await admin`SELECT to_regnamespace(${name})::text AS schema,
    (SELECT count(*)::int FROM pg_roles WHERE rolname = ${name}) AS roles`;

  return left?.schema === null && left.roles === 0;
};

const assertPresets = async (workspace: TestWorkspace["workspace"]) => {
  const { objects } = await listObjects(workspace);
  assert.deepEqual(
    objects.map((object) => [object.slug, object.icon]),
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
  const stage = deals.attributes.find((attribute) => attribute.slug === "stage");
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
      onnotice: () => null,
      password,
      port: server.connection.port,
      username,
    });

  after(closeTestPools);

  test("createSample gives a workspace its own Sales sample, with its presets, once", async () => {
    const owner = await createTestWorkspace();

    try {
      const { dataSource } = await createSample(owner.workspace);
      assert.equal(dataSource.health.state, "ok", JSON.stringify(dataSource.health));
      assert.deepEqual(
        [dataSource.name, dataSource.accessMode, dataSource.schemas],
        ["Sales sample", "schema_write", [sampleName(owner.organizationId)]],
      );
      assert.ok(dataSource.sample);
      await assertPresets(owner.workspace);
      const { objects } = await listObjects(owner.workspace);
      assert.deepEqual(
        objects.map((object) => object.approxRows),
        [20, 40, 30],
        "home's cards have a row estimate to show",
      );

      const pages = await Promise.all(
        ["companies", "people", "deals"].map((object) =>
          listRecords(owner.workspace, { limit: 1, object }),
        ),
      );

      assert.deepEqual(
        pages.map((page) => page.total?.count),
        [20, 40, 30],
      );
      const completed = await listSourceTables(owner.workspace, dataSource.id);
      assert.deepEqual(
        [completed.defaultSchema, completed.tables.map((table) => table.name)],
        [sampleName(owner.organizationId), ["companies", "deals", "people"]],
        "the SQL console names its tables unqualified, as its role reads them",
      );
      const again = await createSample(owner.workspace);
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
      const { dataSource } = await createSample(owner.workspace);
      await db.delete(crmObject).where(eq(crmObject.dataSourceId, dataSource.id));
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
    const name = sampleName(owner.organizationId);
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      const { dataSource } = await createSample(owner.workspace);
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
      await deleteDataSource(owner.workspace, dataSource.id);
      await until(() => dropped(admin, name), "the sample's schema and role are dropped");
    } finally {
      await admin.end({ timeout: 1 });
      await owner.remove();
    }
  });

  test("deleting the workspace drops its sample's schema and role", async () => {
    const owner = await createTestWorkspace("Sampled");
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      await createSample(owner.workspace);
      await deleteWorkspace(owner.workspace, "Sampled's workspace");
      await until(
        () => dropped(admin, sampleName(owner.organizationId)),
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
      await createSample(owner.workspace);
      await owner.remove();
      assert.equal(await dropped(admin, sampleName(owner.organizationId)), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropSample(owner.organizationId);
    }
  });

  test("two racing createSample calls leave one sample that deleting drops, though both built it", async () => {
    const owner = await createTestWorkspace();
    const name = sampleName(owner.organizationId);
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

        const first = createSample(owner.workspace);
        await until(waiting(1), "the first build waits for the sample's lock");
        const second = createSample(owner.workspace);
        await until(waiting(2), "the second build, which found no sample, waits too");

        return { first, second };
      });

      const [first, second] = await Promise.all([raced.first, raced.second]);
      assert.equal(first.dataSource.id, second.dataSource.id);
      await deleteDataSource(owner.workspace, first.dataSource.id);
      await until(() => dropped(admin, name), "the rebuilt sample's schema and role are dropped");
    } finally {
      await holder.end({ timeout: 1 });
      await admin.end({ timeout: 1 });
      await dropSample(owner.organizationId);
      await owner.remove();
    }
  });

  test("a drop for a deleted sample leaves the one built since", async () => {
    const organizationId = randomUUID();
    const name = sampleName(organizationId);
    const admin = loginAs(server.admin.username, server.admin.password);

    try {
      const deletedAt = new Date(Date.now() - 1000);
      await buildSample(organizationId, "CREATE TABLE notes (id int PRIMARY KEY)");
      await dropSample(organizationId, deletedAt);
      assert.equal(await dropped(admin, name), false);
      await dropSample(organizationId);
      assert.equal(await dropped(admin, name), true);
    } finally {
      await admin.end({ timeout: 1 });
      await dropSample(organizationId);
    }
  });
});
