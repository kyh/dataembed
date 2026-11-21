import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";
import { getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import { newValueOf, withAppTrigger } from "../testing/app-trigger";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { until } from "../testing/timing";
import { closeTestPools } from "../testing/workspace.fixture";
import { updateAttribute } from "../object/attributes";
import { syncDataSourceRef } from "./data-sources";
import { getObject, updateObject } from "../object/objects";

const HOLD_S = 1.5;

const heldWrite = (table: PgTable) => {
  const name = getTableName(table);

  return until(async () => {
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
    const ws = fixture.owner.workspace;
    const things = await getObject(ws, "things");
    await fixture.customer.unsafe(
      `CREATE TABLE ${fixture.S}.gadgets (id int PRIMARY KEY, name text)`,
    );

    const [renamed, synced] = await withAppTrigger(
      crmObject,
      fixture.owner.organizationId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const renaming = updateObject(ws, { labelPlural: "Gadgets", object: things.object.id });
        await heldWrite(crmObject);

        return await Promise.all([renaming, syncDataSourceRef(ws, fixture.dataSourceId)]);
      },
      { on: "UPDATE", timing: "AFTER", when: `${newValueOf(crmObject.labelPlural)} = 'Gadgets'` },
    );

    assert.equal(renamed.object.labelPlural, "Gadgets");
    assert.deepEqual(synced, { added: 0, missing: 0, tables: 1 });
    const gadgets = await getObject(ws, "gadgets");
    assert.equal(gadgets.object.labelPlural, `Gadgets (${fixture.schema})`);
  });

  test("a sync that loses a field's label to a rename picks a free one", async () => {
    const ws = fixture.owner.workspace;
    const things = await getObject(ws, "things");
    const name = things.attributes.find((field) => field.columnName === "name");
    assert.ok(name);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.things ADD COLUMN notes text`);

    const [, synced] = await withAppTrigger(
      attribute,
      fixture.owner.organizationId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const renaming = updateAttribute(ws, {
          attribute: name.id,
          label: "Notes",
          object: things.object.id,
        });

        await heldWrite(attribute);

        return await Promise.all([renaming, syncDataSourceRef(ws, fixture.dataSourceId)]);
      },
      { on: "UPDATE", timing: "AFTER", when: `${newValueOf(attribute.label)} = 'Notes'` },
    );

    assert.deepEqual(synced, { added: 1, missing: 0, tables: 0 });
    const { attributes } = await getObject(ws, "things");
    assert.deepEqual(
      attributes
        .map((field) => [field.columnName, field.label])
        .filter(([, label]) => /^notes/iu.test(label ?? "")),
      [
        ["name", "Notes"],
        ["notes", "Notes (notes)"],
      ],
    );
  });
});
