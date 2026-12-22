import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { postgresConnection } from "@repo/contract/data-source/postgres-connection";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { emptyViewConfig } from "@repo/contract/view/view-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, dataSources, fields, objects } from "@repo/db/drizzle-schema";

import { createSecretBox } from "../crypto/secret-box.ts";
import {
  getDataSource,
  syncDataSourceRef,
  testDataSource,
  updateConnection,
} from "../data-source/data-sources.ts";
import { dataSourceSecretAad } from "../data-source/secrets.ts";
import { getObject, updateObject } from "../object/objects.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { hasCode, tableChanged } from "../testing/errors.ts";
import { fieldOf } from "../testing/records.ts";
import { jsonRows, sourceEndpoint } from "../testing/source-database.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { createView } from "../view/views.ts";
import { aggregateRecords } from "./record-aggregate.ts";
import { listRecords } from "./record-reads.ts";
import { searchRecords } from "./record-search.ts";
import { updateRecords } from "./record-writes.ts";
import { relatedRecords } from "./related-records.ts";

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
  let accounts: ObjectDetail;
  let deals: ObjectDetail;

  const workspace = () => fixture.owner.workspace;

  const createdOn = async (day: string, timeZone: string) =>
    await listRecords(workspace(), {
      filter: {
        conditions: [{ field: fieldOf(deals, "created_at").id, operator: "eq", value: day }],
        join: "and",
      },
      object: "deals",
      timeZone,
    });

  const idsWhere = async (object: string, conditions: FilterCondition[]) => {
    const page = await listRecords(workspace(), { filter: { conditions, join: "and" }, object });

    return page.records.map((row) => row.id).toSorted();
  };

  const profile = () => fieldOf(accounts, "profile").id;
  const account = () => fieldOf(deals, "account_id").id;
  const name = () => fieldOf(accounts, "name").id;

  const city = async (operator: FilterCondition["operator"], value: string) =>
    await idsWhere("accounts", [{ field: profile(), operator, path: ["address", "city"], value }]);

  const tier = async (operator: "isEmpty" | "isNotEmpty") =>
    await idsWhere("accounts", [{ field: profile(), operator, path: ["tier"], value: "" }]);

  const byName = async (operator: FilterCondition["operator"], value: string) =>
    await idsWhere("deals", [{ field: account(), operator, related: "name", value }]);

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
      const accountCode = fieldOf(deals, "account_code");
      assert.equal(accountCode.type, "number");
      assert.deepEqual(accountCode.config, {});
      assert.equal(fieldOf(deals, "account_id").type, "record_reference");

      const page = await listRecords(workspace(), {
        fields: [fieldOf(deals, "title").id, accountCode.id],
        object: "deals",
      });

      assert.deepEqual(page.referenceLabels, {});
      const labelled = await listRecords(workspace(), { object: "deals" });
      assert.deepEqual(labelled.referenceLabels[accounts.object.id], { "1": "Alpha", "2": "Beta" });
    });

    test("sync turns a reference to a non-key column back into its plain type", async () => {
      const accountCode = fieldOf(deals, "account_code");
      await db
        .update(fields)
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
        .where(eq(fields.id, accountCode.id));

      const forced = await listRecords(workspace(), {
        fields: [accountCode.id],
        object: "deals",
      });

      assert.deepEqual(forced.referenceLabels, {});
      await syncDataSourceRef(workspace(), fixture.dataSourceId);
      const synced = await getObject(workspace(), "deals");
      assert.equal(fieldOf(synced, "account_code").type, "number");
      assert.equal(fieldOf(synced, "account_id").type, "record_reference");
    });

    test("related records skip stale references", async () => {
      const accountCode = fieldOf(deals, "account_code");
      await db
        .update(fields)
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
        .where(eq(fields.id, accountCode.id));
      await db
        .update(fields)
        .set({ missing: true })
        .where(eq(fields.id, fieldOf(accounts, "code").id));
      const { related } = await relatedRecords(workspace(), { object: "accounts", recordId: "1" });
      assert.deepEqual(
        related.map((group) => [group.field.sourceColumn, group.records.map((row) => row.id)]),
        [["account_id", ["1"]]],
      );
      await db
        .update(fields)
        .set({ missing: false })
        .where(eq(fields.id, fieldOf(accounts, "code").id));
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
          related.map((group) => group.field.sourceColumn),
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
      const amount = fieldOf(deals, "amount").id;
      await assert.rejects(
        updateRecords(workspace(), {
          object: "deals",
          records: [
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
        jsonRows(rows).map((row) => row.amount),
        ["10", "20"],
      );

      const { records } = await updateRecords(workspace(), {
        object: "deals",
        records: [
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

      const {
        records: [record],
      } = await updateRecords(workspace(), {
        object: "notes",
        records: [
          { recordId: id.toUpperCase(), values: { [fieldOf(notes, "body").id]: "updated" } },
        ],
      });

      assert.equal(record?.id, id);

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
      assert.ok(page.records.length >= 3);
      assert.equal(page.total?.count, page.records.length);

      if (kiritimati !== todayIn("UTC")) {
        const utc = await createdOn(kiritimati, "UTC");
        assert.deepEqual(utc.records, []);
        assert.equal(utc.total?.count, 0);
      }
    });

    test("an instant falls on the viewer's calendar day, for a column", async () => {
      await fixture.customer.unsafe(
        `UPDATE ${fixture.S}.deals SET created_at = '2025-02-01T04:30:00Z' WHERE id = 3`,
      );
      const newYork = await createdOn("2025-01-31", "America/New_York");
      assert.deepEqual(
        newYork.records.map((row) => row.id),
        ["3"],
      );
      const utc = await createdOn("2025-01-31", "UTC");
      assert.deepEqual(utc.records, []);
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
            field: account(),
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
          conditions: [{ field: account(), operator: "eq", related: name(), value: "Beta" }],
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
            field: fieldOf(deals, "title").id,
            operator: "eq",
            related: "name",
            value: "x",
          },
        ]),
        hasCode("BAD_REQUEST", /isn't a reference/u),
      );
      await assert.rejects(
        idsWhere("deals", [{ field: account(), operator: "eq", related: "nope", value: "x" }]),
        hasCode("BAD_REQUEST"),
      );
      await assert.rejects(
        idsWhere("deals", [
          {
            field: account(),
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
            conditions: [{ field: "account_id", operator: "eq", related: "name", value: "Beta" }],
            join: "and",
          },
        },
        name: "Beta deals",
        object: deals.object.id,
        type: "table",
      });

      assert.deepEqual(view.config.filter.conditions, [
        { field: account(), operator: "eq", related: name(), value: "Beta" },
      ]);
    });

    test("a target table or column gone is refused as drift", async () => {
      const related = [
        { field: account(), operator: "eq" as const, related: "name", value: "Alpha" },
      ];

      await db.update(fields).set({ missing: true }).where(eq(fields.id, name()));

      try {
        await assert.rejects(idsWhere("deals", related), tableChanged(/Name no longer exists/u));
      } finally {
        await db.update(fields).set({ missing: false }).where(eq(fields.id, name()));
      }

      await db.update(objects).set({ missing: true }).where(eq(objects.id, accounts.object.id));

      try {
        await assert.rejects(idsWhere("deals", related), tableChanged());
      } finally {
        await db.update(objects).set({ missing: false }).where(eq(objects.id, accounts.object.id));
      }

      assert.deepEqual(await idsWhere("deals", related), ["1"]);
    });
  });

  describe("checkbox filters", () => {
    test("an empty checkbox counts as false", async () => {
      const fieldId = fieldOf(deals, "won").id;

      const cases: ["eq" | "ne", string, string[]][] = [
        ["eq", "false", ["2", "3"]],
        ["eq", "true", ["1"]],
        ["ne", "true", ["2", "3"]],
        ["ne", "false", ["1"]],
      ];

      await runInOrder(cases, async ([operator, value, expected]) => {
        const page = await listRecords(workspace(), {
          filter: { conditions: [{ field: fieldId, operator, value }], join: "and" },
          object: "deals",
        });

        assert.deepEqual(
          page.records.map((row) => row.id).toSorted(),
          expected,
          `${operator} ${value}`,
        );
      });
    });
  });

  describe("search", () => {
    test("matches a date label by its text", async () => {
      const { object } = await updateObject(workspace(), {
        labelField: fieldOf(accounts, "founded").id,
        object: accounts.object.id,
      });

      assert.equal(object.labelFieldId, fieldOf(accounts, "founded").id);

      const { results } = await searchRecords(workspace(), {
        limit: 10,
        object: "accounts",
        query: "2020",
      });

      assert.deepEqual(results, [{ id: "1", label: "2020-03-01", object: "accounts" }]);

      const numeric = await updateObject(workspace(), {
        labelField: fieldOf(accounts, "code").id,
        object: accounts.object.id,
      });

      assert.equal(numeric.object.labelFieldId, fieldOf(accounts, "code").id);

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
          conditions: [{ field: fieldOf(crawlers, "label").id, operator: "iLike", value: "item" }],
          join: "and",
        },
        object: "crawlers",
      });

      assert.equal(page.total, null);
      assert.equal(page.records.length, 50);
      assert.ok(Date.now() - started < 9000, "the count gave up at its budget");
    });
  });

  describe("board columns (group)", () => {
    test("an enum column's select groups a connected object's records", async () => {
      const temperature = fieldOf(deals, "temperature");
      assert.equal(temperature.type, "select");
      const { records } = await listRecords(workspace(), { object: "deals" });
      const [first, second] = records;
      assert.ok(first && second);
      await updateRecords(workspace(), {
        object: "deals",
        records: [{ recordId: first.id, values: { [temperature.id]: "hot" } }],
      });
      await updateRecords(workspace(), {
        object: "deals",
        records: [{ recordId: second.id, values: { [temperature.id]: "cold" } }],
      });

      const column = async (value: string | null) =>
        await listRecords(workspace(), {
          group: { field: "temperature", value },
          object: "deals",
        });

      const hot = await column("hot");
      assert.deepEqual(
        hot.records.map((record) => record.id),
        [first.id],
      );
      assert.equal(hot.total?.count, 1);
      const none = await column(null);
      assert.deepEqual(
        none.records.map((record) => record.id),
        records.slice(2).map((record) => record.id),
      );
      assert.equal(none.total?.count, records.length - 2);
    });
  });

  describe("sync after an upstream type change", () => {
    test("re-types the field and drops view conditions that no longer apply", async () => {
      const score = fieldOf(deals, "score");
      assert.equal(score.type, "text");

      const { view } = await createView(workspace(), {
        config: {
          ...emptyViewConfig(),
          filter: {
            conditions: [{ field: score.id, operator: "iLike", value: "1" }],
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
      assert.equal(fieldOf(synced, "score").type, "number");
      assert.equal(fieldOf(synced, "score").sourceType, "int4");
      assert.deepEqual(
        synced.views.find((candidate) => candidate.id === view.id)?.config.filter.conditions,
        [],
      );
      const viewPage = await listRecords(workspace(), { object: "deals", viewId: view.id });
      assert.equal(viewPage.records.length, 3);

      const high = await listRecords(workspace(), {
        filter: {
          conditions: [{ field: score.id, operator: "gt", value: "5" }],
          join: "and",
        },
        object: "deals",
      });

      assert.deepEqual(
        high.records.map((row) => [row.id, row.values[score.id]]),
        [["1", 12]],
      );
    });
  });

  describe("credentials that no longer decrypt", () => {
    test("fail its test with a clear message and can be entered again", async () => {
      const row = await db.query.dataSources.findFirst({ where: { id: fixture.dataSourceId } });
      assert.ok(row);

      const otherKey = createSecretBox({
        authSecret: "a-different-auth-secret-from-before-the-rotation",
        dataEncryptionKey: undefined,
      });

      const { password } = sourceEndpoint();
      await db
        .update(dataSources)
        .set({
          secrets: await otherKey.seal(
            JSON.stringify({ password }),
            dataSourceSecretAad(row.workspaceId, row.id),
          ),
        })
        .where(eq(dataSources.id, row.id));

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
      assert.equal(page.records.length, 2);
      const retested = await testDataSource(workspace(), row.id);
      assert.equal(retested.ok, true);
    });
  });
});
