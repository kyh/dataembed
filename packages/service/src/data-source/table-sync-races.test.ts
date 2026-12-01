import "../testing/test-env.ts";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";
import { getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import { updateField } from "../field/fields.ts";
import { getObject, updateObject } from "../object/objects.ts";
import { newValueOf, withAppTrigger } from "../testing/app-trigger.ts";
import type { ConnectedFixture } from "../testing/connected-source.ts";
import { createConnectedFixture } from "../testing/connected-source.ts";
import { dbSuiteSkip } from "../testing/db-suite.ts";
import { until } from "../testing/timing.ts";
import { closeTestPools } from "../testing/workspace.fixture.ts";
import { syncDataSourceRef } from "./data-sources.ts";

const HOLD_S = 1.5;

const heldWrite = async (table: PgTable) => {
  const name = getTableName(table);

  await until(async () => {
    const sleeping = await db.$client.unsafe(
      "SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND query ILIKE $1",
      [`update "${name}"%`],
    );

    return sleeping.length > 0;
  }, `an update of ${name} is held in its trigger`);
};

describe("a sync racing a rename to the same name", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.things (id int PRIMARY KEY, name text);`,
    );
  });

  after(async () => {
    try {
      await fixture.remove();
    } finally {
      await closeTestPools();
    }
  });

  test("a sync that loses an object's name to a rename picks a free one", async () => {
    const { workspace } = fixture.owner;
    const things = await getObject(workspace, "things");
    await fixture.customer.unsafe(
      `CREATE TABLE ${fixture.S}.gadgets (id int PRIMARY KEY, name text)`,
    );

    const [renamed, synced] = await withAppTrigger(
      objects,
      fixture.owner.workspaceId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const renaming = updateObject(workspace, {
          labelPlural: "Gadgets",
          object: things.object.id,
        });

        await heldWrite(objects);

        return await Promise.all([renaming, syncDataSourceRef(workspace, fixture.dataSourceId)]);
      },
      { on: "UPDATE", timing: "AFTER", when: `${newValueOf(objects.labelPlural)} = 'Gadgets'` },
    );

    assert.equal(renamed.object.labelPlural, "Gadgets");
    assert.deepEqual(synced, { added: 0, missing: 0, tables: 1 });
    const gadgets = await getObject(workspace, "gadgets");
    assert.equal(gadgets.object.labelPlural, `Gadgets (${fixture.schema})`);
  });

  test("a sync that loses a field's label to a rename picks a free one", async () => {
    const { workspace } = fixture.owner;
    const things = await getObject(workspace, "things");
    const name = things.fields.find((field) => field.sourceColumn === "name");
    assert.ok(name);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.things ADD COLUMN notes text`);

    const [, synced] = await withAppTrigger(
      fieldTable,
      fixture.owner.workspaceId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const renaming = updateField(workspace, {
          field: name.id,
          label: "Notes",
          object: things.object.id,
        });

        await heldWrite(fieldTable);

        return await Promise.all([renaming, syncDataSourceRef(workspace, fixture.dataSourceId)]);
      },
      { on: "UPDATE", timing: "AFTER", when: `${newValueOf(fieldTable.label)} = 'Notes'` },
    );

    assert.deepEqual(synced, { added: 1, missing: 0, tables: 0 });
    const { fields } = await getObject(workspace, "things");
    assert.deepEqual(
      fields
        .map((field) => [field.sourceColumn, field.label])
        .filter(([, label]) => /^notes/iu.test(label ?? "")),
      [
        ["name", "Notes"],
        ["notes", "Notes (notes)"],
      ],
    );
  });
});
