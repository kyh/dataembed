import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { eq } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { objects } from "@repo/db/drizzle-schema";

import { undoActivity } from "../activity/activity.ts";
import { listSourceTables } from "../data-source/data-sources.ts";
import { listRecords } from "../record/record-reads.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { backendOf, waiterOn } from "../testing/row-locks.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { describeWorkspace } from "../workspace/describe.ts";
import { sessionWorkspace } from "../workspace/workspace-context.ts";
import { listObjects } from "./object-list.ts";
import { getObject, updateObject } from "./objects.ts";

const FIXTURE = (S: string) => `
CREATE TABLE ${S}.customers (id int PRIMARY KEY, "Full Name" text NOT NULL);
INSERT INTO ${S}.customers VALUES (1, 'Ann');
CREATE TABLE ${S}.payroll (id int PRIMARY KEY, salary numeric NOT NULL);
`;

describe("hidden tables", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  const asMember = () =>
    sessionWorkspace(
      { id: fixture.owner.userId, name: "Member" },
      fixture.owner.workspaceId,
      "member",
    );

  const hiddenNow = async (slug: string) => {
    const { objects: listed } = await listObjects(fixture.owner.workspace);

    return listed.find((object) => object.slug === slug)?.hidden;
  };

  before(async () => {
    fixture = await createConnectedFixture(FIXTURE);
  });

  after(async () => {
    await fixture.remove();
    await closeTestPools();
  });

  test("a member hides and shows a table, as they do a field", async () => {
    await updateObject(asMember(), { hidden: true, object: "payroll" });
    assert.equal(await hiddenNow("payroll"), true);
    await updateObject(asMember(), { hidden: false, object: "payroll" });
    assert.equal(await hiddenNow("payroll"), false);
  });

  test("a hidden table is listed, flagged, and read as before", async () => {
    const { object } = await updateObject(fixture.owner.workspace, {
      hidden: true,
      object: "payroll",
    });

    assert.equal(object.hidden, true);
    assert.equal(await hiddenNow("payroll"), true);
    const page = await listRecords(fixture.owner.workspace, { object: "payroll" });
    assert.equal(page.records.length, 0);
    const { object: payroll } = await getObject(fixture.owner.workspace, "payroll");
    assert.equal(payroll.hidden, true);
  });

  test("agents are told which tables are hidden, and every table's and column's name", async () => {
    const { objects: described } = await describeWorkspace(fixture.owner.workspace, {});
    const payroll = described.find((object) => object.slug === "payroll");
    const customers = described.find((object) => object.slug === "customers");
    assert.equal(payroll?.hidden, true);
    assert.equal(customers?.hidden, undefined);
    assert.equal(customers?.table, `${fixture.schema}.customers`);
    assert.deepEqual(
      customers?.fields.map((field) => [field.slug, field.column]),
      [
        ["full_name", "Full Name"],
        ["id", "id"],
      ],
    );
  });

  test("the SQL console completes a hidden table's name and columns too", async () => {
    const { defaultSchema, tables } = await listSourceTables(
      fixture.owner.workspace,
      fixture.dataSourceId,
    );

    assert.equal(defaultSchema, "public");
    assert.deepEqual(
      tables.map(({ columns, name, schema }) => [schema, name, columns.toSorted()]),
      [
        [fixture.schema, "customers", ["Full Name", "id"]],
        [fixture.schema, "payroll", ["id", "salary"]],
      ],
    );
  });

  test("an admin shows it again", async () => {
    await updateObject(fixture.owner.workspace, { hidden: false, object: "payroll" });
    assert.equal(await hiddenNow("payroll"), false);
  });

  test("a member's rename leaves hidden a table an admin hid meanwhile, and is theirs to undo", async () => {
    const { object } = await getObject(fixture.owner.workspace, "customers");

    const { renaming } = await db.transaction(async (tx) => {
      await tx.update(objects).set({ hidden: true }).where(eq(objects.id, object.id));
      const rename = updateObject(asMember(), { labelSingular: "Client", object: "customers" });
      await waiterOn(await backendOf(tx));

      return { renaming: rename };
    });

    const { activityIds } = await renaming;
    assert.equal(await hiddenNow("customers"), true);
    await undoActivity(asMember(), { activityIds });
    assert.equal(await hiddenNow("customers"), true);
    const unchanged = await updateObject(asMember(), { object: "customers" });
    assert.deepEqual(unchanged.activityIds, []);
  });
});
