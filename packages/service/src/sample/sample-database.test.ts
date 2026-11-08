// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, test } from "node:test";

import postgres from "postgres";

import {
  createSample,
  deleteDataSource,
  listDataSources,
  updateConnection,
  updateDataSource,
} from "../crm/data-sources";
import { getObject, listObjects } from "../crm/objects";
import { listRecords } from "../crm/records";
import { deleteWorkspace } from "../crm/team";
import { env } from "../env";
import { sampleSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { until } from "../testing/timing";
import { closeTestPools, createTestWorkspace } from "../testing/workspace-fixture";
import { buildSample, dropSample, sampleName, sampleServerOf } from "./sample-database";
import { buildSampleStatements, dropSampleStatements } from "./sample-sql";

/**
 * The sample engine: the server read from its URL, the statements that build and drop a sample,
 * and, on a real sample server (SAMPLE_DATABASE_URL), what a workspace gets from
 * `createSample` and what its role may reach.
 */
describe("the sample server's URL", () => {
  const url = "postgresql://postgres.abc:pw@db.example.com:6543/postgres";

  test("TLS is as its sslmode says, else verify-full with a CA and off without one", () => {
    assert.equal(sampleServerOf(url, null).sslMode, "disable");
    assert.equal(sampleServerOf(url, "CA").sslMode, "verify-full");
    assert.equal(sampleServerOf(`${url}?sslmode=require`, null).sslMode, "verify-full");
    assert.equal(sampleServerOf(`${url}?sslmode=disable`, "CA").sslMode, "disable");
  });

  test("a pooler's tenant comes after the admin's user name", () => {
    const server = sampleServerOf("postgresql://postgres.abc:p%40ss@[::1]/", null);
    assert.deepEqual(
      [server.admin, server.tenant, server.host, server.port, server.database],
      [{ password: "p@ss", username: "postgres.abc" }, "abc", "::1", 5432, "postgres"],
    );
    assert.equal(sampleServerOf("postgresql://postgres:pw@localhost/samples", null).tenant, null);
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

  test("wait for the sample's lock, then run its SQL as its role on its schema", () => {
    const statements = buildSampleStatements({ ...build, sql: "SELECT 1" });
    assert.match(statements[1] ?? "", /pg_advisory_xact_lock/u);
    assert.deepEqual(statements.slice(-4), [
      `SET LOCAL ROLE "${name}"`,
      `SET LOCAL search_path = "${name}"`,
      "SELECT 1",
      "RESET ROLE",
    ]);
  });
});

/** Whether a sample's schema and role are both gone from the sample server. */
const dropped = async (admin: postgres.Sql, name: string) => {
  const [left] = await admin`SELECT to_regnamespace(${name})::text AS schema,
    (SELECT count(*)::int FROM pg_roles WHERE rolname = ${name}) AS roles`;
  return left?.schema === null && left.roles === 0;
};

describe("samples on the sample server", { skip: sampleSuiteSkip }, () => {
  const server = sampleServerOf(env.SAMPLE_DATABASE_URL ?? "postgresql://unset", null);

  const loginAs = (username: string, password: string) =>
    postgres({
      database: server.database,
      host: server.host,
      max: 1,
      onnotice: () => null,
      password,
      port: server.port,
      username,
    });

  after(closeTestPools);

  test("createSample gives a workspace its own Sales sample, with its presets, once", async () => {
    const owner = await createTestWorkspace();
    try {
      const { dataSource } = await createSample(owner.workspace);
      assert.equal(dataSource.status, "ok", dataSource.lastError ?? "");
      assert.deepEqual(
        [dataSource.name, dataSource.accessMode, dataSource.schemas],
        ["Sales sample", "schema_write", [sampleName(owner.organizationId)]],
      );
      assert.ok(dataSource.sample);
      const { objects } = await listObjects(owner.workspace);
      assert.deepEqual(
        objects.map((object) => [object.slug, object.icon]),
        [
          ["companies", "building-2"],
          ["people", "user"],
          ["deals", "handshake"],
        ],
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
      const deals = await getObject(owner.workspace, "deals");
      assert.deepEqual(
        deals.views.map((view) => view.name),
        ["All deals", "Pipeline"],
      );
      const stage = deals.attributes.find((attribute) => attribute.slug === "stage");
      assert.deepEqual(
        stage?.config.options?.map((option) => option.label),
        ["Lead", "Qualified", "Proposal", "Won", "Lost"],
      );
      const again = await createSample(owner.workspace);
      assert.equal(again.dataSource.id, dataSource.id);
      const listed = await listDataSources(owner.workspace);
      assert.deepEqual(listed.sample, { available: true });
    } finally {
      await dropSample(owner.organizationId);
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
      await deleteDataSource(owner.workspace, dataSource.id);
      await until(() => dropped(admin, name), "the sample's schema and role are dropped");
    } finally {
      await admin.end({ timeout: 1 });
      await dropSample(owner.organizationId);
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
