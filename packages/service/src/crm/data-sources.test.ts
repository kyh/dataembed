// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { ConnectedFixture } from "../testing/connected-source";
import { connectedSuiteSkip, createConnectedFixture } from "../testing/connected-source";
import { closeTestPools } from "../testing/workspace-fixture";
import { createWorkspaceContext } from "../workspace/workspace-context";
import { deleteDataSource, introspectDataSource } from "./data-sources";
import { listRecords } from "./records";

/**
 * Who may see a connected database's tables (introspection lists every table, so admins only),
 * and disconnecting a source while a read of it is still running.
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

  test("is refused to members and allowed to admins", async () => {
    const asRole = (role: string) =>
      createWorkspaceContext({
        actor: { id: fixture.owner.userId, name: "Someone", type: "user" },
        organizationId: fixture.owner.organizationId,
        role,
        userId: fixture.owner.userId,
      });
    await assert.rejects(
      introspectDataSource(asRole("member"), fixture.dataSourceId),
      hasCode("FORBIDDEN", "Only workspace admins can manage data sources."),
    );
    const { tables } = await introspectDataSource(asRole("admin"), fixture.dataSourceId);
    assert.deepEqual(tables.map((table) => table.name).toSorted(), ["customers", "payroll"]);
    const customers = tables.find((table) => table.name === "customers");
    assert.ok(customers?.importedObjectId, "an imported table names its object");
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
