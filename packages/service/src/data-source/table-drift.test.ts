import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import { importRecordsInput } from "@repo/contract/record/import-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSources } from "@repo/db/drizzle-schema";
import { z } from "zod";

import { isORPCError } from "../error-status.ts";
import { deleteField, updateField } from "../field/fields.ts";
import { getObject, listObjects } from "../object/objects.ts";
import { resolveActionTarget } from "../plugin/action-target.ts";
import type { RegisteredAction } from "../plugin/registry.ts";
import { aggregateRecords } from "../record/record-aggregate.ts";
import { importRecords } from "../record/record-import.ts";
import {
  addRecordNote,
  canonicalRecordIds,
  createRecords,
  deleteRecords,
  getRecord,
  listRecords,
  relatedRecords,
  searchRecords,
  updateRecords,
} from "../record/records.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode, tableChanged } from "../testing/errors.ts";
import { sessionClientFor } from "../testing/router-client.ts";
import { until } from "../testing/timing.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { getDataSource, listSourceTables, syncDataSourceRef } from "./data-sources.ts";
import { MISMATCH_RESYNC_MS, STALE_SYNC_MS, startSync } from "./source-health.ts";
import { syncUnderClaim } from "./table-sync.ts";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, name text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
CREATE TABLE ${S}.invoices (id int PRIMARY KEY, total numeric);
CREATE TABLE ${S}.leads (id int PRIMARY KEY, name text, score int);
INSERT INTO ${S}.leads VALUES (1, 'Lee', 7);
CREATE TABLE ${S}.notes (id int PRIMARY KEY, lead_id int REFERENCES ${S}.leads (id));
INSERT INTO ${S}.notes VALUES (1, 1);
`;

type Refused = Parameters<typeof assert.rejects>[0];

describe("tables that change after connecting", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  const readAgo = (msAgo: number) =>
    db
      .update(dataSources)
      .set({
        introspectedAt: new Date(Date.now() - msAgo),
        syncClaimedAt: null,
        syncError: null,
        syncFailedAt: null,
      })
      .where(eq(dataSources.id, fixture.dataSourceId));

  const objectNamed = async (slug: string) => {
    const { objects } = await listObjects(fixture.owner.workspace);

    return objects.find((object) => object.slug === slug);
  };

  const syncingNow = async () => {
    const { syncing } = await listObjects(fixture.owner.workspace);

    return syncing;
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
      missing.object.writeAccess.create.allowed ? null : missing.object.writeAccess.create.reason,
      "table_missing",
    );
    await assert.rejects(
      createRecords(fixture.owner.workspace, { object: "invoices", records: [{ values: {} }] }),
      tableChanged(/is gone from its database/u),
    );
    assert.deepEqual(
      missing.fields.map((field) => field.missing),
      [true, true],
    );
    assert.equal(await missingNow("old_invoices"), false);
    const completed = await listSourceTables(fixture.owner.workspace, fixture.dataSourceId);
    assert.deepEqual(
      completed.tables.map((table) => table.name),
      ["customers", "leads", "notes", "old_invoices"],
      "the SQL console doesn't complete a table that's gone",
    );

    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.old_invoices RENAME TO invoices`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    const back = await getObject(fixture.owner.workspace, "invoices");
    assert.equal(back.object.missing, false);
    assert.deepEqual(
      back.fields.map((field) => field.missing),
      [false, false],
    );
    assert.equal(await missingNow("old_invoices"), true);
  });

  test("an action on a missing table is refused, and runs once a sync finds the table back", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.invoices RENAME TO gone_invoices`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.gone_invoices RENAME TO invoices`);

    const fill: RegisteredAction = {
      description: "Fills invoices.",
      icon: "sparkles",
      id: "fill",
      input: z.object({}),
      pluginId: "test",
      prepare: () => async () => await Promise.resolve({ kind: "result" }),
      requires: ["update"],
      target: "object",
      title: "Fill",
    };

    const target = { object: "invoices" };
    await assert.rejects(
      resolveActionTarget(fixture.owner.workspace, fill, target),
      tableChanged(/is gone from its database/u),
    );
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    const resolved = await resolveActionTarget(fixture.owner.workspace, fill, target);
    assert.equal(resolved.kind, "object");
  });

  const claimTwice = async () => {
    const row = await db.query.dataSources.findFirst({ where: { id: fixture.dataSourceId } });
    assert.ok(row);
    const earlier = await startSync(row, "asked");
    assert.ok(earlier);
    const later = await startSync(earlier.source, "asked");
    assert.ok(later);

    return { earlier, later };
  };

  test("of two syncs, the later claim's tables stand: an earlier one that commits after it changes nothing", async () => {
    const { earlier, later } = await claimTwice();
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.widgets (id int PRIMARY KEY)`);
    const synced = await syncUnderClaim(later);
    assert.equal(synced.tables, 1);
    assert.equal(await syncingNow(), false, "the later claim ended with its commit");

    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.gadgets (id int PRIMARY KEY)`);
    assert.deepEqual(await syncUnderClaim(earlier), { added: 0, missing: 0, tables: 0 });
    assert.equal(await objectNamed("gadgets"), undefined, "the later sync's tables stand");
    assert.notEqual(await objectNamed("widgets"), undefined);
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.gadgets`);
  });

  test("an earlier sync that commits first is applied, and the source stays syncing until the later one ends", async () => {
    const { earlier, later } = await claimTwice();
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.sprockets (id int PRIMARY KEY)`);
    const first = await syncUnderClaim(earlier);
    assert.equal(first.tables, 1);
    assert.equal(await syncingNow(), true, "the later claim still holds");
    assert.deepEqual(await syncUnderClaim(later), { added: 0, missing: 0, tables: 0 });
    assert.equal(await syncingNow(), false);
  });

  test("a sync whose source was connected elsewhere meanwhile says so, and reads nothing in", async () => {
    const row = await db.query.dataSources.findFirst({ where: { id: fixture.dataSourceId } });
    assert.ok(row);
    const attempt = await startSync(row, "asked");
    assert.ok(attempt);
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.levers (id int PRIMARY KEY)`);

    const connectedAs = (connectionVersion: number) =>
      db
        .update(dataSources)
        .set({ connectionVersion, syncClaimedAt: null })
        .where(eq(dataSources.id, fixture.dataSourceId));

    await connectedAs(row.connectionVersion + 1);
    await assert.rejects(
      syncUnderClaim(attempt),
      hasCode("CONFLICT", /was changed while it synced/u),
    );
    assert.equal(await objectNamed("levers"), undefined);
    await connectedAs(row.connectionVersion);
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.levers`);
  });

  test("two syncs asked for at once both answer", async () => {
    const answers = await Promise.all([
      syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId),
      syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId),
    ]);

    assert.deepEqual(answers, [
      { added: 0, missing: 0, tables: 0 },
      { added: 0, missing: 0, tables: 0 },
    ]);
    assert.equal(await syncingNow(), false);
  });

  test("listing objects syncs a source read long ago: new tables and columns appear", async () => {
    await fixture.customer.unsafe(
      `CREATE TABLE ${fixture.S}.orders (id int PRIMARY KEY, placed date);
ALTER TABLE ${fixture.S}.customers ADD COLUMN email text;`,
    );
    await readAgo(STALE_SYNC_MS + 60_000);
    const stale = await listObjects(fixture.owner.workspace);
    assert.equal(stale.syncing, true);
    assert.equal(
      stale.objects.find((object) => object.slug === "orders"),
      undefined,
    );
    await until(async () => !(await syncingNow()), "it lands");
    assert.notEqual(await objectNamed("orders"), undefined, "orders appears");
    await until(async () => {
      const { fields } = await getObject(fixture.owner.workspace, "customers");

      return fields.some((field) => field.sourceColumn === "email");
    }, "the email column appears");
  });

  test("a source read recently isn't synced again by listing it", async () => {
    await fixture.customer.unsafe(`CREATE TABLE ${fixture.S}.refunds (id int PRIMARY KEY)`);
    await readAgo(60_000);
    assert.equal(await syncingNow(), false);

    const [row] = await db
      .select({ at: dataSources.introspectedAt })
      .from(dataSources)
      .where(eq(dataSources.id, fixture.dataSourceId));

    assert.ok(row?.at && row.at.getTime() < Date.now() - 30_000, "the stamp is left as it was");
    assert.equal(await objectNamed("refunds"), undefined);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
  });

  test("a search that names no object answers without a table gone since the last sync, and names it", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.invoices RENAME TO away_invoices`);
    await readAgo(0);
    const found = await searchRecords(fixture.owner.workspace, { limit: 5, query: "Ann" });
    assert.deepEqual(found.skipped, ["invoices"]);
    assert.deepEqual(
      found.results.filter((result) => result.object === "customers"),
      [{ id: "1", label: "Ann", object: "customers" }],
    );
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.away_invoices RENAME TO invoices`);
  });

  test("a search that skips a table gone since the last sync leaves a sync claimed, as a refusal does", async () => {
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.invoices RENAME TO away_invoices`);
    await readAgo(MISMATCH_RESYNC_MS + 10_000);
    const found = await searchRecords(fixture.owner.workspace, { limit: 5, query: "Ann" });
    assert.deepEqual(found.skipped, ["invoices"]);
    assert.equal(await syncingNow(), true);
    await until(async () => !(await syncingNow()), "it lands");
    assert.equal(await missingNow("invoices"), true);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.away_invoices RENAME TO invoices`);
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    assert.equal(await missingNow("invoices"), false);
  });

  test("a call refused because a table changed leaves a sync claimed: the objects say so until it lands", async () => {
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.customers`);
    await readAgo(MISMATCH_RESYNC_MS + 10_000);
    const owner = sessionClientFor(fixture.owner.userId);
    const workspace = fixture.owner.slug;
    await assert.rejects(owner.records.list({ object: "customers", workspace }), tableChanged());
    assert.equal(await syncingNow(), true);
    await until(async () => !(await syncingNow()), "it lands");
    assert.equal(await missingNow("customers"), true, "customers is flagged missing");

    await assert.rejects(owner.records.list({ object: "customers", workspace }), tableChanged());
    assert.equal(await syncingNow(), false);
  });

  test("every record operation refuses a table flagged missing before the source is asked", async () => {
    const { workspace } = fixture.owner;
    const object = "customers";

    const importing = async (dryRun: boolean) =>
      await importRecords(
        workspace,
        importRecordsInput.parse({ dryRun, object, rows: [{ name: "Bo" }] }),
      );

    const operations: [string, Refused][] = [
      ["list", async () => await listRecords(workspace, { object })],
      ["get", async () => await getRecord(workspace, { object, recordId: "1" })],
      ["search", async () => await searchRecords(workspace, { limit: 5, object, query: "Ann" })],
      ["related", async () => await relatedRecords(workspace, { object, recordId: "1" })],
      [
        "aggregate",
        async () => await aggregateRecords(workspace, aggregateRecordsInput.parse({ object })),
      ],
      ["create", async () => await createRecords(workspace, { object, records: [{ values: {} }] })],
      [
        "update",
        async () =>
          await updateRecords(workspace, { object, records: [{ recordId: "1", values: {} }] }),
      ],
      ["delete", async () => await deleteRecords(workspace, { object, recordIds: ["1"] })],
      ["import (dry run)", async () => await importing(true)],
      ["import", async () => await importing(false)],
      [
        "note",
        async () => await addRecordNote(workspace, { message: "Hi", object, recordId: "1" }),
      ],
      ["canonical ids", async () => await canonicalRecordIds(workspace, object, ["1"])],
    ];

    await runInOrder(operations, async ([name, operation]) => {
      await assert.rejects(operation, tableChanged(/is gone from its database/u), name);
    });
  });

  test("a column flagged missing is refused wherever a statement names it", async () => {
    const { workspace } = fixture.owner;
    const object = "leads";
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.leads DROP COLUMN score`);
    await syncDataSourceRef(workspace, fixture.dataSourceId);
    const { fields } = await getObject(workspace, object);
    const score = fields.find((field) => field.sourceColumn === "score");
    assert.equal(score?.missing, true);
    const fieldId = score.id;
    const completed = await listSourceTables(workspace, fixture.dataSourceId);
    assert.deepEqual(
      completed.tables.find((table) => table.name === "leads")?.columns.toSorted(),
      ["id", "name"],
      "nor a column that's gone",
    );

    const refusesScore = (error: Error) =>
      tableChanged(/^Score no longer exists in .+\.leads: it can't be filtered/u)(error) &&
      isORPCError(error) &&
      z.object({ fieldId: z.string() }).safeParse(error.data).data?.fieldId === fieldId;

    const statements: [string, Refused][] = [
      [
        "filter",
        async () =>
          await listRecords(workspace, {
            filter: { conditions: [{ field: fieldId, operator: "eq", value: "7" }], join: "and" },
            object,
          }),
      ],
      [
        "sort",
        async () =>
          await listRecords(workspace, { object, sorts: [{ field: fieldId, direction: "asc" }] }),
      ],
      [
        "group",
        async () =>
          await aggregateRecords(
            workspace,
            aggregateRecordsInput.parse({ groupBy: [{ field: fieldId }], object }),
          ),
      ],
      [
        "measure",
        async () =>
          await aggregateRecords(
            workspace,
            aggregateRecordsInput.parse({ measures: [{ field: fieldId, fn: "sum" }], object }),
          ),
      ],
      [
        "update",
        async () =>
          await updateRecords(workspace, {
            object,
            records: [{ recordId: "1", values: { score: 8 } }],
          }),
      ],
      [
        "create",
        async () => await createRecords(workspace, { object, records: [{ values: { score: 8 } }] }),
      ],
      [
        "import match",
        async () =>
          await importRecords(
            workspace,
            importRecordsInput.parse({ match: ["score"], object, rows: [{ name: "Kim" }] }),
          ),
      ],
      [
        "import rows",
        async () =>
          await importRecords(
            workspace,
            importRecordsInput.parse({ dryRun: true, object, rows: [{ id: 2, score: 8 }] }),
          ),
      ],
    ];

    await runInOrder(statements, async ([name, statement]) => {
      await assert.rejects(statement, refusesScore, name);
    });

    const page = await listRecords(workspace, { object });
    assert.deepEqual(
      page.records.map((row) => [row.id, fieldId in row.values]),
      [["1", false]],
    );
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.leads ADD COLUMN score int`);
    await syncDataSourceRef(workspace, fixture.dataSourceId);
  });

  test("a gone table reached through a reference is left out, not refused", async () => {
    const { workspace } = fixture.owner;

    const groupsOf = async () => {
      const { related } = await relatedRecords(workspace, { object: "leads", recordId: "1" });

      return related.map((group) => group.object.slug);
    };

    assert.deepEqual(await groupsOf(), ["notes"]);
    await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.notes`);
    await syncDataSourceRef(workspace, fixture.dataSourceId);
    assert.equal(await missingNow("notes"), true);
    assert.deepEqual(await groupsOf(), []);
  });

  test("a synced table pushed past the cap by tables before it isn't flagged missing", async () => {
    const capped = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.zz_kept (id int PRIMARY KEY, name text);`,
    );

    try {
      await capped.customer.unsafe(
        `DO $$ BEGIN FOR i IN 1..2000 LOOP
          EXECUTE format('CREATE TABLE %I.%I ()', '${capped.schema}', 'a' || lpad(i::text, 4, '0'));
        END LOOP; END $$`,
      );
      await syncDataSourceRef(capped.owner.workspace, capped.dataSourceId);

      const kept = await getObject(capped.owner.workspace, "zz_kept");
      assert.equal(kept.object.missing, false);
      assert.deepEqual(
        kept.fields.map((field) => field.missing),
        [false, false],
      );
    } finally {
      await capped.remove();
    }
  });

  test("a background sync that fails is recorded in the source's health; one that works clears it", async () => {
    const sourceRow = async () => {
      const row = await db.query.dataSources.findFirst({ where: { id: fixture.dataSourceId } });
      assert.ok(row);

      return row;
    };

    const stateNow = async () => {
      const { dataSource: source } = await getDataSource(
        fixture.owner.workspace,
        fixture.dataSourceId,
      );

      return source.health.state;
    };

    const original = await sourceRow();

    const connectTo = (connection: typeof original.connection, versionsAhead: number) =>
      db
        .update(dataSources)
        .set({ connection, connectionVersion: original.connectionVersion + versionsAhead })
        .where(eq(dataSources.id, fixture.dataSourceId));

    await connectTo({ ...original.connection, port: 1 }, 1);
    await readAgo(STALE_SYNC_MS + 60_000);
    await listObjects(fixture.owner.workspace);
    await until(async () => (await stateNow()) === "sync_failed", "the failure is recorded");

    await connectTo(original.connection, 2);
    const failed = await sourceRow();
    await syncDataSourceRef(fixture.owner.workspace, fixture.dataSourceId);
    assert.equal(await stateNow(), "ok");
    const recovered = await sourceRow();
    assert.ok(
      failed.introspectedAt &&
        recovered.introspectedAt &&
        recovered.introspectedAt > failed.introspectedAt,
      "the sync moved introspectedAt",
    );
  });

  test("a field is deleted only once its column is gone; a sync keeps it deleted, and a column back is a new field", async () => {
    const { workspace } = fixture.owner;
    const sync = async () => await syncDataSourceRef(workspace, fixture.dataSourceId);

    const nicknameOf = async () => {
      const { fields } = await getObject(workspace, "contacts");

      return fields.find((field) => field.sourceColumn === "nickname");
    };

    await fixture.customer.unsafe(
      `CREATE TABLE ${fixture.S}.contacts (id int PRIMARY KEY, nickname text)`,
    );
    await sync();
    const first = await nicknameOf();
    assert.ok(first);
    await updateField(workspace, { field: first.id, label: "Alias", object: "contacts" });
    await assert.rejects(
      deleteField(workspace, { field: first.id, object: "contacts" }),
      hasCode("BAD_REQUEST", /still in its table/u),
    );
    await assert.rejects(
      deleteField(workspace, { field: "id", object: "contacts" }),
      hasCode("BAD_REQUEST", /key column/u),
    );

    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.contacts DROP COLUMN nickname`);
    await sync();
    const gone = await nicknameOf();
    assert.equal(gone?.missing, true);
    assert.deepEqual(await deleteField(workspace, { field: first.id, object: "contacts" }), {
      deleted: true,
    });
    await sync();
    assert.equal(await nicknameOf(), undefined, "a sync doesn't bring back a gone column's field");

    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.contacts ADD COLUMN nickname text`);
    await sync();
    const back = await nicknameOf();
    assert.ok(back);
    assert.notEqual(back.id, first.id);
    assert.deepEqual(
      [back.label, back.missing],
      [first.label, false],
      "its settings were forgotten",
    );
  });
});
