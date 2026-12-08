import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { connectionFailureOf } from "@repo/contract/data-source/data-source-schema";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";

import { listObjects } from "../object/objects.ts";
import { listRecords } from "../record/records.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture, heldViewSql, holdReads } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { checkNameOf, hasCode, violatesCheck } from "../testing/errors.ts";
import { startPgProxy, targetOf } from "../testing/pg-proxy.ts";
import { routerClientFor } from "../testing/router-client.ts";
import { backendOf, waiterOn } from "../testing/row-locks.ts";
import { sourceConnection, sourceDatabaseUrl } from "../testing/source-database.ts";
import { timed, until } from "../testing/timing.ts";
import { closeTestPools, testKeyPrincipal } from "../testing/workspace.fixture.ts";
import {
  connectDataSource,
  disconnectDataSource,
  getDataSource,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
  updateDataSource,
} from "./data-sources.ts";
import { isSyncDue } from "./source-health.ts";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE ${S}.payroll (id int PRIMARY KEY, salary numeric NOT NULL);
`;

const HELD = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
${heldViewSql(S, "customers")}
`;

describe("data source tables", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("connecting browses every table; a sync is refused to members and to keys without admin", async () => {
    const keyOf = (creatorRole: MemberRole, scope: Scope) =>
      routerClientFor(testKeyPrincipal(fixture.owner, scope, creatorRole));

    const { objects } = await listObjects(fixture.owner.workspace);
    assert.deepEqual(objects.map((object) => object.slug).toSorted(), ["customers", "payroll"]);
    const input = { dataSource: fixture.dataSourceId, workspace: fixture.owner.slug };
    await assert.rejects(
      keyOf("member", "admin").dataSources.sync(input),
      hasCode("FORBIDDEN", "Only workspace owners and admins can do this. Ask an owner or admin."),
    );
    await assert.rejects(
      keyOf("admin", "write").dataSources.sync(input),
      hasCode("FORBIDDEN", "This key doesn't have the Admin scope (admin). Create a key with it."),
    );
    const admin = keyOf("admin", "admin");
    await admin.dataSources.get(input);
    assert.deepEqual(
      await admin.dataSources.sync({
        dataSource: `Fixture ${fixture.schema}`,
        workspace: fixture.owner.slug,
      }),
      {
        added: 0,
        missing: 0,
        tables: 0,
      },
    );
  });

  test("a role that could change the schema can't connect, and a sync or a test that finds it so fails the connection until it can't", async () => {
    const role = `de_grows_${randomUUID().slice(0, 8)}`;
    const { S, customer, owner, schema } = fixture;
    await customer.unsafe(
      `CREATE ROLE ${role} LOGIN PASSWORD 'grows-pass';
       GRANT ${role} TO CURRENT_USER;
       GRANT USAGE, CREATE ON SCHEMA ${S} TO ${role};
       GRANT SELECT ON ALL TABLES IN SCHEMA ${S} TO ${role};`,
    );

    const { connection, ...rest } = await sourceConnection(schema);

    const input = {
      ...rest,
      connection: { ...connection, password: "grows-pass", username: role },
      name: `Grows ${role}`,
    };

    try {
      await assert.rejects(connectDataSource(owner.workspace, input), (error: Error) => {
        const failure = connectionFailureOf(error);

        return (
          failure?.kind === "ddl_rights" &&
          failure.message.includes(`can create tables in ${schema}`)
        );
      });
      await customer.unsafe(`REVOKE CREATE ON SCHEMA ${S} FROM ${role}`);
      const { dataSource } = await connectDataSource(owner.workspace, input);
      assert.equal(dataSource.health.state, "ok", JSON.stringify(dataSource.health));

      await customer.unsafe(`GRANT CREATE ON SCHEMA ${S} TO ${role}`);
      await assert.rejects(syncDataSourceRef(owner.workspace, dataSource.id));
      const failedRow = await db.query.dataSources.findFirst({ where: { id: dataSource.id } });
      assert.ok(failedRow);
      assert.equal(
        isSyncDue(failedRow, "listed"),
        false,
        "a listing doesn't sync it again at once",
      );
      const { dataSource: refused } = await getDataSource(owner.workspace, dataSource.id);
      assert.deepEqual(
        refused.health.state === "connection_failed" ? refused.health.kind : refused.health,
        "ddl_rights",
      );

      await customer.unsafe(`REVOKE CREATE ON SCHEMA ${S} FROM ${role}`);
      const tested = await testDataSource(owner.workspace, dataSource.id);
      assert.equal(tested.ok, true, JSON.stringify(tested));
      const { dataSource: fixed } = await getDataSource(owner.workspace, dataSource.id);
      assert.equal(fixed.health.state, "ok", JSON.stringify(fixed.health));
      await disconnectDataSource(owner.workspace, dataSource.id);
    } finally {
      await customer.unsafe(`DROP OWNED BY ${role}; DROP ROLE ${role}`);
    }
  });

  test("disconnecting answers while a read of the source is held, which then runs to its end", async () => {
    const other = await createConnectedFixture(HELD);

    try {
      const hold = await holdReads(other.customer, other.S);

      try {
        const reading = timed(listRecords(other.owner.workspace, { object: "held_customers" }));
        await until(hold.waiting, "the read is waiting on the lock");
        await disconnectDataSource(other.owner.workspace, other.dataSourceId);
        assert.equal(await hold.waiting(), true, "disconnecting didn't wait for the read");
        await hold.release();
        const { value: page } = await reading;
        assert.equal(page?.records.length, 1);
      } finally {
        await hold.release();
      }
    } finally {
      await other.remove();
    }
  });

  test("saving over a connection saved since it was read is refused", async () => {
    const other = await createConnectedFixture(FIXTURE);
    const proxy = await startPgProxy(targetOf(sourceDatabaseUrl()));
    const { connection: direct } = await sourceConnection(other.schema);

    const change = async (connection: typeof direct) =>
      await updateConnection(other.owner.workspace, {
        bridge: null,
        connection,
        dataSource: other.dataSourceId,
      });

    try {
      let held = false;
      proxy.addRule({
        action: { kind: "delay", ms: 3000 },
        match: /select/iu,
        onFire: () => {
          held = true;
        },
        once: true,
      });
      const slower = change({ ...direct, host: "127.0.0.1", port: proxy.port });
      await until(() => held, "the slower save's connection test is held");
      await change(direct);
      await assert.rejects(slower, hasCode("CONFLICT"));
      const stored = await db.query.dataSources.findFirst({ where: { id: other.dataSourceId } });
      assert.equal(stored?.connectionVersion, 2);
      assert.equal(stored?.connection.port, direct.port);
    } finally {
      await proxy.close();
      await other.remove();
    }
  });

  test("a settings save writes only what it names, keeping a rename made meanwhile", async () => {
    const { saving } = await db.transaction(async (tx) => {
      await tx
        .update(dataSources)
        .set({ name: "Renamed meanwhile", nameKey: nameKey("Renamed meanwhile") })
        .where(eq(dataSources.id, fixture.dataSourceId));

      const save = updateDataSource(fixture.owner.workspace, {
        dataSource: fixture.dataSourceId,
        schemas: [fixture.schema],
      });

      await waiterOn(await backendOf(tx));

      return { saving: save };
    });

    const { dataSource: saved } = await saving;
    assert.equal(saved.name, "Renamed meanwhile");
  });

  test("the store refuses a password on a source a bridge reaches, and a bridge for the sample", async () => {
    const ofFixture = eq(dataSources.id, fixture.dataSourceId);

    await assert.rejects(
      db
        .update(dataSources)
        .set({ bridgeId: randomUUID(), secrets: sql`'sealed'` })
        .where(ofFixture),
      violatesCheck(checkNameOf(dataSources, "local_secrets")),
    );

    await assert.rejects(
      db
        .update(dataSources)
        .set({ bridgeId: randomUUID(), sampleBuiltAt: new Date(), secrets: null })
        .where(ofFixture),
      violatesCheck(checkNameOf(dataSources, "sample_direct")),
    );
  });
});
