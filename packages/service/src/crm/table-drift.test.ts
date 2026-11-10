// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { TABLE_CHANGED_REASON } from "@repo/contract/error-data";
import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";

import { resolveActionTarget } from "../plugins/action-target";
import type { RegisteredAction } from "../plugins/registry";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { until } from "../testing/timing";
import { closeTestPools } from "../testing/workspace-fixture";
import { getObject, listObjects } from "./objects";
import { createRecords, getRecord, listRecords } from "./records";
import { syncDataSourceRef } from "./data-sources";
import { MISMATCH_RESYNC_MS, STALE_SYNC_MS } from "./table-sync";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
CREATE TABLE ${S}.invoices (id int PRIMARY KEY, total numeric);
`;

const tableChanged = (message?: RegExp) => (error: Error) =>
  hasCode("PRECONDITION_FAILED", message)(error) &&
  error instanceof ORPCError &&
  error.data?.reason === TABLE_CHANGED_REASON;

describe("tables that change after connecting", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  const readAgo = (msAgo: number) =>
    db
      .update(dataSource)
      .set({ introspectedAt: new Date(Date.now() - msAgo) })
      .where(eq(dataSource.id, fixture.dataSourceId));

  const objectNamed = async (slug: string) => {
    const { objects } = await listObjects(fixture.owner.workspace);
    return objects.find((object) => object.slug === slug);
  };

  const missingNow = async (slug: string) => {
    const object = await objectNamed(slug);
    return object?.missing;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a sync flags a dropped table's object missing, and a table back makes it whole again", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.invoices RENAME TO old_invoices`);
    const dropped = await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    assert.equal(dropped.missing, 2, "both of its columns are gone with it");
    const missing = await getObject(fixture.owner.workspace, "invoices");
    assert.equal(missing.object.missing, true);
    assert.equal(
      missing.object.writeAccess.insert.allowed ? null : missing.object.writeAccess.insert.reason,
      "table_missing",
    );
    await assert.rejects(
      createRecords(fixture.owner.workspace, { object: "invoices", records: [{ values: {} }] }),
      tableChanged(/is gone from its database/u),
    );
    assert.deepEqual(
      missing.attributes.map((attribute) => attribute.drift),
      ["missing", "missing"],
    );
    // The old table's other name is a table of its own now.
    assert.equal(await missingNow("old_invoices"), false);

    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.old_invoices RENAME TO invoices`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    const back = await getObject(fixture.owner.workspace, "invoices");
    assert.equal(back.object.missing, false);
    assert.deepEqual(
      back.attributes.map((attribute) => attribute.drift),
      ["ok", "ok"],
    );
    assert.equal(await missingNow("old_invoices"), true);
  });

  test("an action on a missing table starts a sync, so it runs again once the table is back", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.invoices RENAME TO gone_invoices`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.gone_invoices RENAME TO invoices`);
    await readAgo(MISMATCH_RESYNC_MS + 10_000);
    const fill: RegisteredAction = {
      agent: false,
      attributeTypes: [],
      description: "Fills invoices.",
      icon: "sparkles",
      id: "fill",
      input: z.object({}),
      pluginId: "test",
      prepare: () => () => Promise.resolve({ kind: "result" }),
      requires: ["update"],
      target: "object",
      title: "Fill",
    };
    const target = { object: "invoices" };
    await assert.rejects(
      resolveActionTarget(fixture.owner.workspace, fill, target),
      tableChanged(/is gone from its database/u),
    );
    await until(async () => (await missingNow("invoices")) === false, "invoices is back");
    const resolved = await resolveActionTarget(fixture.owner.workspace, fill, target);
    assert.equal(resolved.kind, "object");
  });

  test("listing objects syncs a source read long ago: new tables and columns appear", async () => {
    await fixture.customer.unsafe(
      `CREATE TABLE ${fixture.S}.orders (id int PRIMARY KEY, placed date);
ALTER TABLE ${fixture.S}.customers ADD COLUMN email text;`,
    );
    await readAgo(STALE_SYNC_MS + 60_000);
    // This listing finds the source stale: it answers with what was known and syncs after.
    assert.equal(await objectNamed("orders"), undefined);
    await until(async () => (await objectNamed("orders")) !== undefined, "orders appears");
    await until(async () => {
      const { attributes } = await getObject(fixture.owner.workspace, "customers");
      return attributes.some((attribute) => attribute.columnName === "email");
    }, "the email column appears");
  });

  test("a source read recently isn't synced again by listing it", async () => {
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.refunds (id int PRIMARY KEY)`);
    await readAgo(60_000);
    await listObjects(fixture.owner.workspace);
    const [row] = await db
      .select({ at: dataSource.introspectedAt })
      .from(dataSource)
      .where(eq(dataSource.id, fixture.dataSourceId));
    assert.ok(row?.at && row.at.getTime() < Date.now() - 30_000, "the stamp is left as it was");
    assert.equal(await objectNamed("refunds"), undefined);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
  });

  test("a query on a dropped table syncs the source: its object is flagged missing", async () => {
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.customers`);
    // Read longer ago than a mismatch waits for, not long enough to be stale for a listing.
    await readAgo(MISMATCH_RESYNC_MS + 10_000);
    await assert.rejects(
      listRecords(fixture.owner.workspace, { object: "customers" }),
      tableChanged(),
    );
    await until(
      async () => (await missingNow("customers")) === true,
      "customers is flagged missing",
    );
    // Flagged missing, its records are refused before the source is asked.
    await assert.rejects(
      listRecords(fixture.owner.workspace, { object: "customers" }),
      tableChanged(/is gone from its database/u),
    );
    await assert.rejects(
      getRecord(fixture.owner.workspace, { object: "customers", recordId: "1" }),
      tableChanged(/is gone from its database/u),
    );
  });

  test("a background sync that fails is recorded on the source; one that works clears it", async () => {
    const sourceRow = async () => {
      const row = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });
      assert.ok(row);
      return row;
    };
    const { secrets } = await sourceRow();
    await db
      .update(dataSource)
      .set({ secrets: "no longer opens" })
      .where(eq(dataSource.id, fixture.dataSourceId));
    await readAgo(STALE_SYNC_MS + 60_000);
    await listObjects(fixture.owner.workspace);
    await until(async () => {
      const row = await sourceRow();
      return row.status === "error";
    }, "the failure is recorded");
    const failed = await sourceRow();
    assert.match(failed.lastError ?? "", /stored password/u);

    await db.update(dataSource).set({ secrets }).where(eq(dataSource.id, fixture.dataSourceId));
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    const recovered = await sourceRow();
    assert.equal(recovered.status, "ok");
    assert.equal(recovered.lastError, null);
  });
});
