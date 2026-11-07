// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import {
  createConnectedFixture,
  customerConnection,
  customerDatabaseUrl,
} from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { startPgProxy, targetOf } from "../testing/pg-proxy";
import { routerClientFor } from "../testing/router-client";
import { until } from "../testing/timing";
import { closeTestPools } from "../testing/workspace-fixture";
import { deleteDataSource, introspectDataSource, updateConnection } from "./data-sources";
import { syncDataSource } from "./import";
import { listRecords } from "./records";

/**
 * Who may see a connected database's tables (introspection lists every table, so admins holding
 * `settings:manage` only), only the tables asked for, and disconnecting a source while a read of
 * it is still running.
 */
const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE ${S}.payroll (id int PRIMARY KEY, salary numeric NOT NULL);
`;

/** A view whose every read takes 3 s. */
const SLOW = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
CREATE VIEW ${S}.slow_customers AS
  SELECT customers.id, customers.name FROM ${S}.customers CROSS JOIN pg_sleep(3) AS slept;
`;

describe("data source introspection", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE, ["customers"]);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("is refused to members and to keys without settings:manage, allowed to admins", async () => {
    const keyOf = (creatorRole: MemberRole, scopes: Scope[]) =>
      routerClientFor({
        key: {
          creatorId: fixture.owner.userId,
          creatorRole,
          expiresAt: null,
          id: "00000000-0000-4000-8000-0000000000d5",
          name: "Script",
          organizationId: fixture.owner.organizationId,
          scopes,
        },
        kind: "api_key",
      });
    const input = { dataSource: fixture.dataSourceId };
    await assert.rejects(
      keyOf("member", ["settings:manage"]).dataSources.introspect(input),
      hasCode("FORBIDDEN", "Only workspace owners and admins can do this. Ask an owner or admin."),
    );
    await assert.rejects(
      keyOf("admin", ["schema:read"]).dataSources.introspect(input),
      hasCode(
        "FORBIDDEN",
        "This key doesn't have Admin: manage settings (settings:manage). An owner or admin can create a key with it.",
      ),
    );
    const admin = keyOf("admin", ["settings:manage"]);
    const { tables } = await admin.dataSources.introspect(input);
    assert.deepEqual(tables.map((table) => table.name).toSorted(), ["customers", "payroll"]);
    const customers = tables.find((table) => table.name === "customers");
    assert.ok(customers?.importedObjectId, "an imported table names its object");
    assert.ok(customers.columns.length > 0);

    await assert.rejects(
      admin.dataSources.get(input),
      hasCode("FORBIDDEN"),
      "it needs schema:read",
    );
    // Only the tables asked for, the source named by its name as well as its id.
    const only = await admin.dataSources.introspect({
      dataSource: `Fixture ${fixture.schema}`,
      tables: [{ schema: fixture.schema, table: "payroll" }],
    });
    assert.deepEqual(
      only.tables.map((table) => [table.name, table.columns.map((column) => column.name)]),
      [["payroll", ["id", "salary"]]],
    );
  });

  test("reading the catalog changes nothing: only a sync says the source was last read for it", async () => {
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

    await introspectDataSource(fixture.owner.workspace, { dataSource: fixture.dataSourceId });
    assert.equal(await stamped(), null);

    await syncDataSource(fixture.owner.workspace, fixture.dataSourceId);
    assert.ok(await stamped());
  });

  test("disconnecting answers at once, while a slow read of the source runs to its end", async () => {
    const other = await createConnectedFixture(SLOW, ["slow_customers"]);
    try {
      const reading = listRecords(other.owner.workspace, { object: "slow_customers" });
      await until(async () => {
        const sleeping = await other.customer.unsafe(
          "SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND query LIKE $1",
          [`%${other.schema}%`],
        );
        return sleeping.length > 0;
      }, "the slow read is running");
      const started = Date.now();
      await deleteDataSource(other.owner.workspace, other.dataSourceId);
      assert.ok(Date.now() - started < 1000, `disconnecting took ${Date.now() - started} ms`);
      // The read in flight finishes on the pool being drained.
      const page = await reading;
      assert.equal(page.rows.length, 1);
    } finally {
      await other.remove();
    }
  });

  test("saving over a connection saved since it was read is refused", async () => {
    const other = await createConnectedFixture(FIXTURE, ["customers"]);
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
});
