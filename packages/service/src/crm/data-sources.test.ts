// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import { nameKey } from "@repo/contract/workspace/display-name";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, heldViewSql, holdReads } from "../testing/connected-source";
import { customerConnection, customerDatabaseUrl } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import { routerClientFor } from "../testing/router-client";
import { backendOf, waiterOn } from "../testing/row-locks";
import { timed, until } from "../testing/timing";
import { closeTestPools } from "../testing/workspace-fixture";
import {
  deleteDataSource,
  syncDataSourceRef,
  updateConnection,
  updateDataSource,
} from "./data-sources";
import { listObjects } from "./objects";
import { listRecords } from "./records";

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
      routerClientFor({
        key: {
          creatorId: fixture.owner.userId,
          creatorRole,
          id: "00000000-0000-4000-8000-0000000000d5",
          name: "Script",
          organizationId: fixture.owner.organizationId,
          scope,
        },
        kind: "api_key",
      });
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
    // Admin reaches what read does; the source is named by its name as well as its id.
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

  test("a sync says when the source was last read for it", async () => {
    const stamped = async () => {
      const [row] = await db
        .select({ at: dataSource.introspectedAt })
        .from(dataSource)
        .where(eq(dataSource.id, fixture.dataSourceId));
      return row?.at ?? null;
    };
    await db
      .update(dataSource)
      .set({ introspectedAt: null })
      .where(eq(dataSource.id, fixture.dataSourceId));

    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    assert.ok(await stamped());
  });

  test("disconnecting answers while a read of the source is held, which then runs to its end", async () => {
    const other = await createConnectedFixture(HELD);
    try {
      const hold = await holdReads(other.customer, other.S);
      try {
        const reading = timed(listRecords(other.owner.workspace, { object: "held_customers" }));
        await until(hold.waiting, "the read is waiting on the lock");
        await deleteDataSource(other.owner.workspace, other.dataSourceId);
        assert.equal(await hold.waiting(), true, "disconnecting didn't wait for the read");
        await hold.release();
        // The read in flight finishes on the pool being drained.
        const { value: page } = await reading;
        assert.equal(page?.rows.length, 1);
      } finally {
        await hold.release();
      }
    } finally {
      await other.remove();
    }
  });

  test("saving over a connection saved since it was read is refused", async () => {
    const other = await createConnectedFixture(FIXTURE);
    const proxy = await startPgProxy(targetOf(customerDatabaseUrl()));
    const direct = customerConnection(other.schema).connection;
    const change = (connection: typeof direct) =>
      updateConnection(other.owner.workspace, { connection, dataSource: other.dataSourceId });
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
      const stored = await db.query.dataSource.findFirst({ where: { id: other.dataSourceId } });
      assert.equal(stored?.secretVersion, 2);
      assert.equal(stored?.connection.port, direct.port);
    } finally {
      await proxy.close();
      await other.remove();
    }
  });

  test("a settings save writes only what it names, keeping a rename made meanwhile", async () => {
    const { saving } = await db.transaction(async (tx) => {
      await tx
        .update(dataSource)
        .set({ name: "Renamed meanwhile", nameKey: nameKey("Renamed meanwhile") })
        .where(eq(dataSource.id, fixture.dataSourceId));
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
});
