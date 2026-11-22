import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { postgresConnection } from "@repo/contract/data-source/postgres-connection";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, attribute, crmObject, dataSource } from "@repo/db/drizzle-schema";

import { createSecretBox } from "../crypto/secret-box";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { customerEndpoint } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode, tableChanged } from "../testing/errors";
import { attributeOf } from "../testing/records";
import { closeTestPools } from "../testing/workspace.fixture";
import {
  getDataSource,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
} from "../data-source/data-sources";
import { getObject, updateObject } from "../object/objects";
import { listRecords, relatedRecords, searchRecords, updateRecord, updateRecords } from "./records";
import { dataSourceSecretAad } from "../data-source/sources";
import { createView } from "../view/views";
import { aggregateRecords } from "./record-aggregate";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.accounts (
  id int PRIMARY KEY,
  code int UNIQUE NOT NULL,
  name text NOT NULL,
  founded date,
  profile jsonb
);
CREATE TYPE ${S}.temperature AS ENUM ('hot', 'cold');
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  account_code int REFERENCES ${S}.accounts (code),
  account_id int REFERENCES ${S}.accounts (id),
  amount numeric CHECK (amount > 0),
  score text,
  won boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  note text,
  temperature ${S}.temperature
);
CREATE TABLE ${S}.notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), body text);
INSERT INTO ${S}.accounts VALUES
  (1, 2, 'Alpha', '2020-03-01', '{"address": {"city": "Berlin"}, "tier": "gold"}'),
  (2, 1, 'Beta', '2019-07-15', '{"address": {"city": "Paris"}, "tier": ""}');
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

  const idsWhere = async (object: string, conditions: FilterCondition[]) => {
    const page = await listRecords(workspace(), { filter: { conditions, join: "and" }, object });

    return page.rows.map((row) => row.id).toSorted();
  };

  const profile = () => attributeOf(accounts, "profile").id;
  const account = () => attributeOf(deals, "account_id").id;
  const name = () => attributeOf(accounts, "name").id;

  const city = (operator: FilterCondition["operator"], value: string) =>
    idsWhere("accounts", [{ attributeId: profile(), operator, path: ["address", "city"], value }]);

  const tier = (operator: "isEmpty" | "isNotEmpty") =>
    idsWhere("accounts", [{ attributeId: profile(), operator, path: ["tier"], value: "" }]);

  const byName = (operator: FilterCondition["operator"], value: string) =>
    idsWhere("deals", [{ attributeId: account(), operator, related: "name", value }]);

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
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

      assert.deepEqual(forced.referenceLabels, {});
      await syncDataSourceRef(workspace(), fixture.dataSourceId);
      const synced = await getObject(workspace(), "deals");
      assert.equal(attributeOf(synced, "account_code").type, "number");
      assert.equal(attributeOf(synced, "account_id").type, "record_reference");
    });

    test("related records skip stale references", async () => {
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
      await syncDataSourceRef(workspace(), fixture.dataSourceId);
    });

    test("related records keep the first twenty live references, in order", async () => {
      const linkColumns = (prefix: string, count: number) =>
        Array.from(
          { length: count },
          (_, index) =>
            `${prefix}_${String(index + 1).padStart(2, "0")} int REFERENCES ${fixture.S}.accounts (id)`,
        ).join(", ");

      await fixture.customer.unsafe(
        `CREATE TABLE ${fixture.S}.gone_links (id int PRIMARY KEY, ${linkColumns("gone", 3)})`,
      );
      await syncDataSourceRef(workspace(), fixture.dataSourceId);
      await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.gone_links`);
      await fixture.customer.unsafe(
        `CREATE TABLE ${fixture.S}.ties (id int PRIMARY KEY, ${linkColumns("tie", 20)})`,
      );
      await syncDataSourceRef(workspace(), fixture.dataSourceId);

      try {
        const { related } = await relatedRecords(workspace(), {
          object: "accounts",
          recordId: "1",
        });

        assert.deepEqual(
          related.map((group) => group.attribute.columnName),
          [
            "account_id",
            ...Array.from(
              { length: 19 },
              (_, index) => `tie_${String(index + 1).padStart(2, "0")}`,
            ),
          ],
        );
      } finally {
        await fixture.customer.unsafe(`DROP TABLE ${fixture.S}.ties`);
        await syncDataSourceRef(workspace(), fixture.dataSourceId);
      }
    });
  });

  describe("updates", () => {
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
        records.map((record) => [record.id, record.values[amount]]),
        [
          ["1", 5],
          ["2", 6],
        ],
      );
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
        .select({ kind: activity.kind, recordId: activity.recordId })
        .from(activity)
        .where(eq(activity.objectId, notes.object.id));

      assert.deepEqual(events, [{ kind: "record_updated", recordId: id }]);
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

    test("an instant falls on the viewer's calendar day, for a column", async () => {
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
    });
  });

  describe("filters inside a field and across a reference", () => {
    test("a json path compares the text at its keys", async () => {
      assert.deepEqual(await city("eq", "Berlin"), ["1"]);
      assert.deepEqual(await city("iLike", "AR"), ["2"]);
      assert.deepEqual(await city("ne", "Berlin"), ["2"]);
      assert.deepEqual(await tier("isNotEmpty"), ["1"]);
      assert.deepEqual(await tier("isEmpty"), ["2"]);
    });

    test("a related field filters by the record a reference points to", async () => {
      assert.deepEqual(await byName("eq", "Alpha"), ["1"]);
      assert.deepEqual(await byName("iLike", "a"), ["1", "2"]);
      assert.deepEqual(await byName("ne", "Alpha"), ["2"]);

      assert.deepEqual(
        await idsWhere("deals", [
          {
            attributeId: account(),
            operator: "eq",
            path: ["address", "city"],
            related: profile(),
            value: "Paris",
          },
        ]),
        ["2"],
      );

      const { groups } = await aggregateRecords(workspace(), {
        filter: {
          conditions: [{ attributeId: account(), operator: "eq", related: name(), value: "Beta" }],
          join: "and",
        },
        groupBy: [],
        limit: 10,
        measures: [{ fn: "count" }],
        object: "deals",
        sort: { by: "group", direction: "asc" },
      });

      assert.deepEqual(groups, [{ keys: [], values: [1] }]);
    });

    test("a related condition is checked against the target's field", async () => {
      await assert.rejects(
        idsWhere("deals", [
          {
            attributeId: attributeOf(deals, "title").id,
            operator: "eq",
            related: "name",
            value: "x",
          },
        ]),
        hasCode("BAD_REQUEST", /isn't a reference/u),
      );
      await assert.rejects(
        idsWhere("deals", [
          { attributeId: account(), operator: "eq", related: "nope", value: "x" },
        ]),
        hasCode("BAD_REQUEST"),
      );
      await assert.rejects(
        idsWhere("deals", [
          {
            attributeId: account(),
            operator: "isRelativeToToday",
            related: "name",
            value: "1 day",
          },
        ]),
        hasCode("BAD_REQUEST", /can't be filtered with "isRelativeToToday"/u),
      );
    });

    test("a view keeps a related field by id, whatever name it was given", async () => {
      const { view } = await createView(workspace(), {
        config: {
          ...emptyViewConfig(),
          filter: {
            conditions: [
              { attributeId: "account_id", operator: "eq", related: "name", value: "Beta" },
            ],
            join: "and",
          },
        },
        name: "Beta deals",
        object: deals.object.id,
        type: "table",
      });

      assert.deepEqual(view.config.filter.conditions, [
        { attributeId: account(), operator: "eq", related: name(), value: "Beta" },
      ]);
    });

    test("a target table or column gone is refused as drift", async () => {
      const related = [
        { attributeId: account(), operator: "eq" as const, related: "name", value: "Alpha" },
      ];

      await db.update(attribute).set({ drift: "missing" }).where(eq(attribute.id, name()));

      try {
        await assert.rejects(idsWhere("deals", related), tableChanged(/Name no longer exists/u));
      } finally {
        await db.update(attribute).set({ drift: "ok" }).where(eq(attribute.id, name()));
      }

      await db
        .update(crmObject)
        .set({ drift: "missing" })
        .where(eq(crmObject.id, accounts.object.id));

      try {
        await assert.rejects(idsWhere("deals", related), tableChanged());
      } finally {
        await db.update(crmObject).set({ drift: "ok" }).where(eq(crmObject.id, accounts.object.id));
      }

      assert.deepEqual(await idsWhere("deals", related), ["1"]);
    });
  });

  describe("checkbox filters", () => {
    test("an empty checkbox counts as false", async () => {
      const attributeId = attributeOf(deals, "won").id;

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
          `${operator} ${value}`,
        );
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

      assert.deepEqual(results, [{ id: "1", label: "2020-03-01", object: "accounts" }]);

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

      assert.deepEqual(byCode.results, [{ id: "1", label: "2", object: "accounts" }]);
    });
  });

  describe("counts", () => {
    test("a count that runs past its 5 s budget leaves the total out; the rows still come", async () => {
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
    test("an enum column's select groups a connected object's records", async () => {
      const temperature = attributeOf(deals, "temperature");
      assert.equal(temperature.type, "select");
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
        type: "table",
      });

      await fixture.customer.unsafe(
        `ALTER TABLE ${fixture.S}.deals ALTER COLUMN score TYPE int USING score::int`,
      );
      await syncDataSourceRef(workspace(), fixture.dataSourceId);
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
          secrets: await otherKey.seal(
            JSON.stringify({ password }),
            dataSourceSecretAad(row.organizationId, row.id),
          ),
        })
        .where(eq(dataSource.id, row.id));

      const { dataSource: unreadable } = await getDataSource(workspace(), row.id);
      assert.deepEqual(unreadable.health, { state: "credentials_unreadable" });
      assert.deepEqual(await testDataSource(workspace(), row.id), {
        kind: "auth",
        message: "The stored credentials can't be read anymore. Enter them again.",
        ok: false,
      });
      await assert.rejects(
        listRecords(workspace(), { object: "accounts" }),
        hasCode("PRECONDITION_FAILED"),
      );

      const { dataSource: updated } = await updateConnection(workspace(), {
        bridge: null,
        connection: {
          ...postgresConnection.parse({ ...row.connection, kind: "postgres" }),
          password,
        },
        dataSource: row.name,
      });

      assert.deepEqual(updated.health, { state: "ok" });
      const page = await listRecords(workspace(), { object: "accounts" });
      assert.equal(page.rows.length, 2);
      const retested = await testDataSource(workspace(), row.id);
      assert.equal(retested.ok, true);
    });
  });
});
