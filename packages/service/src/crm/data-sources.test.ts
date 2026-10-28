// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { Scope } from "@repo/contract/access";
import type { MemberRole } from "@repo/contract/workspace/workspace-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import { connectedSuiteSkip, createConnectedFixture } from "../testing/connected-source";
import { routerClientFor } from "../testing/router-client";
import { closeTestPools } from "../testing/workspace-fixture";
import { deleteDataSource } from "./data-sources";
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

const hasCode = (code: string, message?: string) => (error: Error) =>
  "code" in error && error.code === code && (message === undefined || error.message === message);

describe("data source introspection", { skip: connectedSuiteSkip }, () => {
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

  test("disconnecting answers at once, while a slow read of the source runs to its end", async () => {
    const other = await createConnectedFixture(SLOW, ["slow_customers"]);
    try {
      const reading = listRecords(other.owner.workspace, { object: "slow_customers" });
      await sleep(500);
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
});
