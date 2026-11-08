// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { getManagedPool } from "../datasource/postgres/pool-cache";
import { withAppTrigger } from "../testing/app-trigger";
import type { ConnectedFixture } from "../testing/connected-source";
import { createConnectedFixture } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { until } from "../testing/timing";
import { bootstrapTestWorkspace, closeTestPools } from "../testing/workspace-fixture";
import { updateAttribute } from "./attributes";
import { importTables, syncDataSource } from "./import";
import { createObject, getObject } from "./objects";

/**
 * Import and sync pick free names (`import.ts`) from what is taken when they start; a create or
 * rename to the same name committing while they run takes it first. Each such write is held open
 * here by a trigger on our database (sleeping after its row's insert or update, for this
 * workspace only), so the import or sync meets its row in the unique index, waits, and loses the
 * race.
 */
const HOLD_S = 1.5;

/** Waits until a `statement` of our `table` sleeps in its trigger (the write is held open). */
const heldWrite = (statement: "insert into" | "update", table: "attribute" | "object") =>
  until(async () => {
    const sleeping = await getManagedPool().unsafe(
      "SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND query ILIKE $1",
      [`${statement} "${table}"%`],
    );
    return sleeping.length > 0;
  }, `a ${statement} of ${table} is held in its trigger`);

describe("import and sync racing a create of the same name", { skip: dbSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.gadgets (id int PRIMARY KEY, name text);
CREATE TABLE ${S}.things (id int PRIMARY KEY, name text);`,
      ["things"],
    );
    await bootstrapTestWorkspace(fixture.owner.organizationId);
  });

  after(async () => {
    try {
      await fixture.remove();
    } finally {
      await closeTestPools();
    }
  });

  test("an import that loses an object's name and slug to a create picks free ones", async () => {
    const ws = fixture.owner.workspace;
    const [created, imported] = await withAppTrigger(
      "object",
      fixture.owner.organizationId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const creating = createObject(ws, {
          icon: "box",
          labelPlural: "Gadgets",
          labelSingular: "Gadget",
          slug: "gadgets",
        });
        await heldWrite("insert into", "object");
        const importing = importTables(ws, {
          dataSource: fixture.dataSourceId,
          tables: [{ schema: fixture.schema, table: "gadgets" }],
        });
        return await Promise.all([creating, importing]);
      },
      { timing: "AFTER", when: "NEW.origin = 'managed'" },
    );
    assert.equal(created.object.labelPlural, "Gadgets");
    const [object] = imported.objects;
    assert.ok(object);
    assert.equal(object.labelPlural, `Gadgets (${fixture.schema})`);
    assert.notEqual(object.slug, "gadgets");
  });

  test("a sync that loses a field's label to a rename picks a free one", async () => {
    const ws = fixture.owner.workspace;
    const things = await getObject(ws, "things");
    const name = things.attributes.find((attribute) => attribute.columnName === "name");
    assert.ok(name);
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.things ADD COLUMN notes text`);
    const [, synced] = await withAppTrigger(
      "attribute",
      fixture.owner.organizationId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const renaming = updateAttribute(ws, {
          attribute: name.id,
          label: "Notes",
          object: things.object.id,
        });
        await heldWrite("update", "attribute");
        return await Promise.all([renaming, syncDataSource(ws, fixture.dataSourceId)]);
      },
      { on: "UPDATE", timing: "AFTER", when: "NEW.label = 'Notes'" },
    );
    assert.deepEqual(synced, { added: 1, missing: 0 });
    const { attributes } = await getObject(ws, "things");
    assert.deepEqual(
      attributes
        .map((attribute) => [attribute.columnName, attribute.label])
        .filter(([, label]) => /^notes/iu.test(label ?? "")),
      [
        ["name", "Notes"],
        ["notes", "Notes (notes)"],
      ],
    );
  });
});
