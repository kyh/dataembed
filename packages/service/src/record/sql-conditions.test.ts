import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { FilterGroup } from "@repo/contract/crm/filter-schema";
import { aggregateRecordsInput } from "@repo/contract/record/aggregate-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { dataSource } from "@repo/db/drizzle-schema";

import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { attributeOf } from "../testing/records";
import { closeTestPools } from "../testing/workspace.fixture";
import { createView } from "../view/views";
import { getObject } from "../object/objects";
import { aggregateRecords } from "./record-aggregate";
import { listRecords } from "./records";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.deals (
  id int PRIMARY KEY,
  title text NOT NULL,
  amount numeric,
  closed_at date
);
CREATE SEQUENCE ${S}.ticket;
INSERT INTO ${S}.deals VALUES
  (1, 'First', 10, NULL),
  (2, 'Second', 2000, '2026-01-02'),
  (3, 'Third', 3000, NULL);
`;

const sqlFilter = (sql: string, join: FilterGroup["join"] = "and") =>
  ({ conditions: [{ sql }], join }) satisfies FilterGroup;

describe("SQL conditions on a connected Postgres", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;
  let deals: ObjectWithSchema;

  const workspace = () => fixture.owner.workspace;
  const title = () => attributeOf(deals, "title").id;

  const titlesWhere = async (filter: FilterGroup) => {
    const page = await listRecords(workspace(), { filter, object: "deals" });

    return {
      titles: page.rows.map((row) => row.values[title()]).toSorted(),
      total: page.total,
    };
  };

  const ticket = async () => {
    const [row] = await fixture.customer.unsafe(
      `SELECT last_value::text AS "n", is_called FROM ${fixture.S}.ticket`,
    );

    return row?.is_called === true ? Number(row.n) : 0;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
    deals = await getObject(workspace(), "deals");
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a list, its total and an aggregate read the rows the expression holds for", async () => {
    const filter = sqlFilter("amount > 1000 AND closed_at IS NULL");

    assert.deepEqual(await titlesWhere(filter), {
      titles: ["Third"],
      total: { count: 1, kind: "exact" },
    });

    const aggregate = await aggregateRecords(
      workspace(),
      aggregateRecordsInput.parse({
        filter,
        groupBy: [],
        measures: [{ attributeId: attributeOf(deals, "amount").id, fn: "sum" }],
        object: "deals",
      }),
    );

    assert.deepEqual(
      aggregate.groups.map((group) => group.values),
      [[3000]],
    );
  });

  test("it joins the fields' conditions, by or as by and", async () => {
    const either = await titlesWhere({
      conditions: [
        { attributeId: title(), operator: "eq", value: "First" },
        { sql: "amount >= 3000" },
      ],
      join: "or",
    });

    assert.deepEqual(either.titles, ["First", "Third"]);
  });

  test("a view keeps one, and a list from the view applies it", async () => {
    const { view } = await createView(workspace(), {
      config: {
        columns: [],
        filter: sqlFilter("lower(title) LIKE 's%'"),
        rowHeight: "short",
        sorts: [],
      },
      name: "Starts with s",
      object: "deals",
      type: "table",
    });

    assert.deepEqual(view.config.filter.conditions, [{ sql: "lower(title) LIKE 's%'" }]);

    const page = await listRecords(workspace(), {
      object: "deals",
      viewId: view.id,
    });

    assert.deepEqual(
      page.rows.map((row) => row.values[title()]),
      ["Second"],
    );
  });

  test("it runs in a READ ONLY transaction: a write in it is refused and changes nothing", async () => {
    const readOnly = await titlesWhere(
      sqlFilter("current_setting('transaction_read_only') = 'on'"),
    );

    assert.equal(readOnly.titles.length, 3);

    const issued = await ticket();

    await assert.rejects(
      listRecords(workspace(), {
        filter: sqlFilter(`nextval('${fixture.schema}.ticket') > 0`),
        object: "deals",
      }),
      hasCode("BAD_REQUEST", /SQL condition doesn't run: .*read-only transaction/u),
    );

    assert.equal(await ticket(), issued);
  });

  test("Postgres's own refusal is worded as the condition's, never as the table having changed", async () => {
    const claimedBefore = await db.query.dataSource.findFirst({
      columns: { syncClaimedAt: true },
      where: { id: fixture.dataSourceId },
    });

    await assert.rejects(
      titlesWhere(sqlFilter("no_such_column = 1")),
      hasCode("BAD_REQUEST", /SQL condition doesn't run: column "no_such_column" does not exist/u),
    );

    await assert.rejects(
      titlesWhere(sqlFilter("title")),
      hasCode("BAD_REQUEST", /SQL condition doesn't run: argument of WHERE must be type boolean/u),
    );

    await assert.rejects(
      titlesWhere(sqlFilter("amount / 0 > 1")),
      hasCode("BAD_REQUEST", /SQL condition doesn't run: division by zero/u),
    );

    const claimedAfter = await db
      .select({ syncClaimedAt: dataSource.syncClaimedAt })
      .from(dataSource)
      .where(eq(dataSource.id, fixture.dataSourceId));

    assert.deepEqual(claimedAfter[0], claimedBefore);
  });

  test("what the schema refuses never reaches the database", async () => {
    for (const sql of ["true; DELETE FROM deals", "amount > $1", "amount > ?", "true) OR (true"]) {
      await assert.rejects(
        listRecords(workspace(), {
          filter: sqlFilter(sql),
          object: "deals",
        }),
        hasCode("BAD_REQUEST"),
        sql,
      );
    }
  });
});
