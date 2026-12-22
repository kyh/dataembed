import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/member/member-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";

import { listObjects } from "../object/object-list.ts";
import { listRecords } from "../record/record-reads.ts";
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
import { disconnectDataSource, updateConnection, updateDataSource } from "./data-sources.ts";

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
    const direct = sourceConnection(other.schema).connection;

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

  test("the store refuses a password on a source a bridge reaches, and a bridge for a demo", async () => {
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
        .set({ bridgeId: randomUUID(), demoBuiltAt: new Date(), secrets: null })
        .where(ofFixture),
      violatesCheck(checkNameOf(dataSources, "sample_direct")),
    );
  });
});
