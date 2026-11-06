// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { emptyViewConfig } from "@repo/contract/crm/view-schema";
import { postgresConnection } from "@repo/contract/data-source/kinds/postgres";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, dataSource, recordEvent } from "@repo/db/drizzle-schema";

import { createSecretBox } from "../crypto/secret-box";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture, customerEndpoint } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { readBackOf } from "../testing/records";
import { closeTestPools } from "../testing/workspace-fixture";
import { createAttribute, deleteAttribute } from "./attributes";
import { testDataSource, updateConnection } from "./data-sources";
import { syncDataSource } from "./import";
import { getObject, updateObject } from "./objects";
import {
  getRecord,
  listRecords,
  relatedRecords,
  searchRecords,
  updateRecord,
  updateRecords,
} from "./records";
import { dataSourceSecretAad } from "./sources";
import { createView } from "./views";

/**
 * The record service over a connected Postgres: references only to the target's key, all-or-
 * nothing bulk updates under canonical ids, date filters in the viewer's time zone, sync after
 * an upstream type change, search on non-text labels, and replacing a password that no longer
 * decrypts.
 */
const FIXTURE = (S: string) => `
CREATE TABLE ${S}.accounts (
  id int PRIMARY KEY,
  code int UNIQUE NOT NULL,
  name text NOT NULL,
  founded date
);
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  account_code int REFERENCES ${S}.accounts (code),
  account_id int REFERENCES ${S}.accounts (id),
  amount numeric CHECK (amount > 0),
  score text,
  won boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ${S}.notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), body text);
INSERT INTO ${S}.accounts VALUES (1, 2, 'Alpha', '2020-03-01'), (2, 1, 'Beta', '2019-07-15');
INSERT INTO ${S}.deals (id, title, account_code, account_id, amount, score, won) VALUES
  (1, 'First', 1, 1, 10, '12', true),
  (2, 'Second', 2, 2, 20, '3', false),
  (3, 'Third', NULL, NULL, 30, NULL, NULL);
INSERT INTO ${S}.notes (id, body) VALUES ('6f1c1a0e-8a8e-4c55-9b55-2a1f3c4d5e6f', 'hello');
CREATE FUNCTION ${S}.slow_label(n int) RETURNS text LANGUAGE plpgsql AS $$
  BEGIN PERFORM pg_sleep(0.03); RETURN 'item ' || n; END $$;
CREATE TABLE ${S}.crawl_base (id int PRIMARY KEY);
INSERT INTO ${S}.crawl_base SELECT generate_series(1, 200);
CREATE VIEW ${S}.crawlers AS SELECT id, ${S}.slow_label(id) AS label FROM ${S}.crawl_base;
`;

const attributeOf = (object: ObjectWithSchema, columnName: string) => {
  const found = object.attributes.find((candidate) => candidate.columnName === columnName);
  assert.ok(found, `attribute for ${columnName}`);
  return found;
};

/** The calendar day it is now in `timeZone`, as YYYY-MM-DD. */
const todayIn = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { day: "2-digit", month: "2-digit", timeZone, year: "numeric" })
    .format(new Date())
    .slice(0, 10);

describe("records on a connected Postgres", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let accounts: ObjectWithSchema;
  let deals: ObjectWithSchema;

  const workspace = () => fixture.owner.workspace;

  const createdOn = (day: string, timeZone: string) =>
    listRecords(workspace(), {
      filter: {
        conditions: [
          { attributeId: attributeOf(deals, "created_at").id, operator: "eq", value: day },
        ],
        join: "and",
      },
      object: "deals",
      timeZone,
    });

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE, ["accounts", "deals", "notes"]);
    accounts = await getObject(workspace(), "accounts");
    deals = await getObject(workspace(), "deals");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  describe("references", () => {
    test("a foreign key to a unique non-key column imports as a plain value", async () => {
      const accountCode = attributeOf(deals, "account_code");
      assert.equal(accountCode.type, "number");
      assert.deepEqual(accountCode.config, {});
      assert.equal(attributeOf(deals, "account_id").type, "record_reference");
      const page = await listRecords(workspace(), {
        attributeIds: [attributeOf(deals, "title").id, accountCode.id],
        object: "deals",
      });
      assert.deepEqual(page.referenceLabels, {});
      const labelled = await listRecords(workspace(), { object: "deals" });
      assert.deepEqual(labelled.referenceLabels[accounts.object.id], { "1": "Alpha", "2": "Beta" });
    });

    test("sync turns a reference to a non-key column back into its plain type", async () => {
      const accountCode = attributeOf(deals, "account_code");
      await db
        .update(attribute)
        .set({
          config: {
            reference: {
              columns: ["account_code"],
              targetColumns: ["code"],
              targetObjectId: accounts.object.id,
            },
          },
          type: "record_reference",
        })
        .where(eq(attribute.id, accountCode.id));
      const forced = await listRecords(workspace(), {
        attributeIds: [accountCode.id],
        object: "deals",
      });
      // Even before a sync, its values are not used as account ids.
      assert.deepEqual(forced.referenceLabels, {});
      await syncDataSource(workspace(), fixture.dataSourceId);
      const synced = await getObject(workspace(), "deals");
      assert.equal(attributeOf(synced, "account_code").type, "number");
      assert.equal(attributeOf(synced, "account_id").type, "record_reference");
    });

    test("a referenced column can't be deleted; related records skip stale references", async () => {
      const accountCode = attributeOf(deals, "account_code");
      await db
        .update(attribute)
        .set({
          config: {
            reference: {
              columns: ["account_code"],
              targetColumns: ["code"],
              targetObjectId: accounts.object.id,
            },
          },
          type: "record_reference",
        })
        .where(eq(attribute.id, accountCode.id));
      await assert.rejects(
        deleteAttribute(workspace(), { attribute: "code", object: "accounts" }),
        hasCode("CONFLICT", /Deals › Account code points at Code/u),
      );
      // The referenced column drifts away upstream: related records still load.
      await db
        .update(attribute)
        .set({ drift: "missing" })
        .where(eq(attribute.id, attributeOf(accounts, "code").id));
      const { related } = await relatedRecords(workspace(), { object: "accounts", recordId: "1" });
      assert.deepEqual(
        related.map((group) => [group.attribute.columnName, group.rows.map((row) => row.id)]),
        [["account_id", ["1"]]],
      );
      await db
        .update(attribute)
        .set({ drift: "ok" })
        .where(eq(attribute.id, attributeOf(accounts, "code").id));
      await syncDataSource(workspace(), fixture.dataSourceId);
    });
  });

  describe("updates", () => {
    test("updateRecords changes nothing when a record is missing", async () => {
      const title = attributeOf(deals, "title").id;
      await assert.rejects(
        updateRecords(workspace(), {
          object: "deals",
          updates: [
            { recordId: "1", values: { [title]: "Renamed" } },
            { recordId: "999", values: { [title]: "Ghost" } },
          ],
        }),
        hasCode("NOT_FOUND", /999/u),
      );
      const [row] = await fixture.customer.unsafe(
        `SELECT title FROM ${fixture.S}.deals WHERE id = 1`,
      );
      assert.equal(row?.title, "First");
    });

    test("updateRecords rolls every row back when one violates a constraint", async () => {
      const amount = attributeOf(deals, "amount").id;
      await assert.rejects(
        updateRecords(workspace(), {
          object: "deals",
          updates: [
            { recordId: "1", values: { [amount]: 5 } },
            { recordId: "2", values: { [amount]: -1 } },
          ],
        }),
        hasCode("BAD_REQUEST"),
      );
      const rows = await fixture.customer.unsafe(
        `SELECT id, amount::text AS amount FROM ${fixture.S}.deals WHERE id IN (1, 2) ORDER BY id`,
      );
      assert.deepEqual(
        rows.map((row) => row.amount),
        ["10", "20"],
      );
      const { records } = await updateRecords(workspace(), {
        object: "deals",
        updates: [
          { recordId: "1", values: { [amount]: 5 } },
          { recordId: "2", values: { [amount]: 6 } },
        ],
      });
      assert.deepEqual(
        records.map((record) => [record.id, readBackOf(record).values[amount]]),
        [
          ["1", 5],
          ["2", 6],
        ],
      );
    });

    test("a non-canonical id writes under the record's canonical id", async () => {
      const { attribute: note } = await createAttribute(workspace(), {
        config: {},
        label: "Owner note",
        object: deals.object.id,
        type: "text",
      });
      const { record } = await updateRecord(workspace(), {
        object: "deals",
        recordId: "01",
        values: { [note.id]: "Call Monday" },
      });
      assert.equal(record.id, "1");
      assert.equal(readBackOf(record).values[note.id], "Call Monday");
      const stored = await getRecord(workspace(), { object: "deals", recordId: "1" });
      assert.equal(stored.record.values[note.id], "Call Monday");
      const events = await db.query.recordEvent.findMany({
        where: { objectId: deals.object.id, recordId: "01" },
      });
      assert.deepEqual(events, []);
    });

    test("an upper-case uuid updates the record and logs under the lower-case id", async () => {
      const notes = await getObject(workspace(), "notes");
      const id = "6f1c1a0e-8a8e-4c55-9b55-2a1f3c4d5e6f";
      const { record } = await updateRecord(workspace(), {
        object: "notes",
        recordId: id.toUpperCase(),
        values: { [attributeOf(notes, "body").id]: "updated" },
      });
      assert.equal(record.id, id);
      const events = await db
        .select({ kind: recordEvent.kind, recordId: recordEvent.recordId })
        .from(recordEvent)
        .where(eq(recordEvent.objectId, notes.object.id));
      assert.deepEqual(events, [{ kind: "updated", recordId: id }]);
    });
  });

  describe("date filters in the viewer's time zone", () => {
    test("'today' is the viewer's day", async () => {
      const kiritimati = todayIn("Pacific/Kiritimati");
      const page = await createdOn(kiritimati, "Pacific/Kiritimati");
      assert.ok(page.rows.length >= 3);
      assert.equal(page.total?.count, page.rows.length);
      if (kiritimati !== todayIn("UTC")) {
        const utc = await createdOn(kiritimati, "UTC");
        assert.deepEqual(utc.rows, []);
        assert.equal(utc.total?.count, 0);
      }
    });

    test("an instant falls on the viewer's calendar day, for columns and overlay values", async () => {
      await fixture.customer.unsafe(
        `UPDATE ${fixture.S}.deals SET created_at = '2025-02-01T04:30:00Z' WHERE id = 3`,
      );
      const newYork = await createdOn("2025-01-31", "America/New_York");
      assert.deepEqual(
        newYork.rows.map((row) => row.id),
        ["3"],
      );
      const utc = await createdOn("2025-01-31", "UTC");
      assert.deepEqual(utc.rows, []);

      const { attribute: followUp } = await createAttribute(workspace(), {
        config: {},
        label: "Follow up",
        object: deals.object.id,
        type: "timestamp",
      });
      await updateRecord(workspace(), {
        object: "deals",
        recordId: "2",
        values: { [followUp.id]: "2025-02-01T04:30:00Z" },
      });
      const overlay = (timeZone: string) =>
        listRecords(workspace(), {
          filter: {
            conditions: [{ attributeId: followUp.id, operator: "eq", value: "2025-01-31" }],
            join: "and",
          },
          object: "deals",
          timeZone,
        });
      const inNewYork = await overlay("America/New_York");
      assert.deepEqual(
        inNewYork.rows.map((row) => row.id),
        ["2"],
      );
      const inUtc = await overlay("UTC");
      assert.deepEqual(inUtc.rows, []);
    });
  });

  describe("checkbox filters", () => {
    test("an empty checkbox counts as false, in a column and in the overlay", async () => {
      const { attribute: flagged } = await createAttribute(workspace(), {
        config: {},
        label: "Flagged",
        object: deals.object.id,
        type: "checkbox",
      });
      await updateRecords(workspace(), {
        object: "deals",
        updates: [
          { recordId: "1", values: { [flagged.id]: true } },
          { recordId: "2", values: { [flagged.id]: false } },
        ],
      });
      for (const attributeId of [attributeOf(deals, "won").id, flagged.id]) {
        const cases: ["eq" | "ne", string, string[]][] = [
          ["eq", "false", ["2", "3"]],
          ["eq", "true", ["1"]],
          ["ne", "true", ["2", "3"]],
          ["ne", "false", ["1"]],
        ];
        for (const [operator, value, expected] of cases) {
          const page = await listRecords(workspace(), {
            filter: { conditions: [{ attributeId, operator, value }], join: "and" },
            object: "deals",
          });
          assert.deepEqual(
            page.rows.map((row) => row.id).toSorted(),
            expected,
            `${attributeId === flagged.id ? "overlay" : "column"} ${operator} ${value}`,
          );
        }
      }
    });
  });

  describe("search", () => {
    test("matches a date label by its text", async () => {
      const { object } = await updateObject(workspace(), {
        labelAttribute: attributeOf(accounts, "founded").id,
        object: accounts.object.id,
      });
      assert.equal(object.labelAttributeId, attributeOf(accounts, "founded").id);
      const { results } = await searchRecords(workspace(), {
        limit: 10,
        object: "accounts",
        query: "2020",
      });
      assert.deepEqual(results, [{ id: "1", label: "2020-03-01" }]);
      const numeric = await updateObject(workspace(), {
        labelAttribute: attributeOf(accounts, "code").id,
        object: accounts.object.id,
      });
      assert.equal(numeric.object.labelAttributeId, attributeOf(accounts, "code").id);
      const byCode = await searchRecords(workspace(), {
        limit: 10,
        object: "accounts",
        query: "2",
      });
      assert.deepEqual(byCode.results, [{ id: "1", label: "2" }]);
    });
  });

  describe("counts", () => {
    test("a count that runs past its 5 s budget leaves the total out; the rows still come", async () => {
      // Each row's label takes 30 ms: a page of 50 reads in under 2 s, counting all 200 takes 6.
      await fixture.importMore(["crawlers"]);
      const crawlers = await getObject(workspace(), "crawlers");
      const started = Date.now();
      const page = await listRecords(workspace(), {
        filter: {
          conditions: [
            { attributeId: attributeOf(crawlers, "label").id, operator: "iLike", value: "item" },
          ],
          join: "and",
        },
        object: "crawlers",
      });
      assert.equal(page.total, null);
      assert.equal(page.rows.length, 50);
      assert.ok(Date.now() - started < 9000, "the count gave up at its budget");
    });
  });

  describe("board columns (group)", () => {
    test("a select field stored in dataembed groups a connected object's records", async () => {
      const { attribute: temperature } = await createAttribute(workspace(), {
        config: {
          options: [
            { color: "red", label: "Hot", value: "hot" },
            { color: "blue", label: "Cold", value: "cold" },
          ],
        },
        label: "Temperature",
        object: "deals",
        type: "select",
      });
      assert.equal(temperature.storage, "overlay");
      const { rows } = await listRecords(workspace(), { object: "deals" });
      const [first, second] = rows;
      assert.ok(first && second);
      await updateRecord(workspace(), {
        object: "deals",
        recordId: first.id,
        values: { [temperature.id]: "hot" },
      });
      await updateRecord(workspace(), {
        object: "deals",
        recordId: second.id,
        values: { [temperature.id]: "cold" },
      });
      const column = (value: string | null) =>
        listRecords(workspace(), {
          group: { attributeId: "temperature", value },
          object: "deals",
        });
      const hot = await column("hot");
      assert.deepEqual(
        hot.rows.map((row) => row.id),
        [first.id],
      );
      assert.equal(hot.total?.count, 1);
      const none = await column(null);
      assert.deepEqual(
        none.rows.map((row) => row.id),
        rows.slice(2).map((row) => row.id),
      );
      assert.equal(none.total?.count, rows.length - 2);
    });
  });

  describe("sync after an upstream type change", () => {
    test("re-types the attribute and drops view conditions that no longer apply", async () => {
      const score = attributeOf(deals, "score");
      assert.equal(score.type, "text");
      const { view } = await createView(workspace(), {
        config: {
          ...emptyViewConfig(),
          filter: {
            conditions: [{ attributeId: score.id, operator: "iLike", value: "1" }],
            join: "and",
          },
        },
        name: "Scored",
        object: deals.object.id,
        personal: false,
        type: "table",
      });
      await fixture.customer.unsafe(
        `ALTER TABLE ${fixture.S}.deals ALTER COLUMN score TYPE int USING score::int`,
      );
      await syncDataSource(workspace(), fixture.dataSourceId);
      const synced = await getObject(workspace(), "deals");
      assert.equal(attributeOf(synced, "score").type, "number");
      assert.equal(attributeOf(synced, "score").sourceType, "int4");
      assert.deepEqual(
        synced.views.find((candidate) => candidate.id === view.id)?.config.filter.conditions,
        [],
      );
      const viewPage = await listRecords(workspace(), { object: "deals", viewId: view.id });
      assert.equal(viewPage.rows.length, 3);
      const high = await listRecords(workspace(), {
        filter: {
          conditions: [{ attributeId: score.id, operator: "gt", value: "5" }],
          join: "and",
        },
        object: "deals",
      });
      assert.deepEqual(
        high.rows.map((row) => [row.id, row.values[score.id]]),
        [["1", 12]],
      );
    });
  });

  describe("credentials that no longer decrypt", () => {
    test("fail its test with a clear message and can be entered again", async () => {
      const row = await db.query.dataSource.findFirst({ where: { id: fixture.dataSourceId } });
      assert.ok(row);
      const otherKey = createSecretBox({
        authSecret: "a-different-auth-secret-from-before-the-rotation",
        dataEncryptionKey: undefined,
      });
      const { password } = customerEndpoint();
      await db
        .update(dataSource)
        .set({
          secrets: otherKey.seal(
            JSON.stringify({ password }),
            dataSourceSecretAad(row.organizationId, row.id),
          ),
        })
        .where(eq(dataSource.id, row.id));

      const failed = await testDataSource(workspace(), row.id);
      assert.deepEqual(failed, {
        kind: "auth",
        message: "The stored credentials can't be read anymore. Enter them again.",
        ok: false,
      });
      const recorded = await db.query.dataSource.findFirst({ where: { id: row.id } });
      assert.equal(recorded?.status, "error");
      assert.equal(recorded?.lastError, failed.ok ? null : failed.message);
      await assert.rejects(
        listRecords(workspace(), { object: "accounts" }),
        hasCode("PRECONDITION_FAILED"),
      );

      const { dataSource: updated } = await updateConnection(workspace(), {
        connection: {
          ...postgresConnection.parse({ ...row.connection, kind: "postgres" }),
          password,
        },
        dataSource: row.name,
      });
      assert.equal(updated.status, "ok");
      assert.equal(updated.lastError, null);
      const page = await listRecords(workspace(), { object: "accounts" });
      assert.equal(page.rows.length, 2);
      const retested = await testDataSource(workspace(), row.id);
      assert.equal(retested.ok, true);
    });
  });
});
