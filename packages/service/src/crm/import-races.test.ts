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
import { createAttribute } from "./attributes";
import { importTables, syncDataSource } from "./import";
import { createObject, getObject } from "./objects";

/**
 * Import and sync pick free names (`import.ts`) from what is taken when they start; a create of
 * the same name committing while they run takes it first. Each such create is held open here by
 * a trigger on our database (sleeping after its row's insert, for this workspace only), so the
 * import or sync meets its row in the unique index, waits, and loses the race.
 */
const HOLD_S = 1.5;

/** Waits until an insert into our `table` sleeps in its trigger (the create is held open). */
const heldInsert = (table: "attribute" | "object") =>
  until(async () => {
    const sleeping = await getManagedPool().unsafe(
      "SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND query ILIKE $1",
      [`insert into "${table}"%`],
    );
    return sleeping.length > 0;
  }, `an insert into ${table} is held in its trigger`);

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
        await heldInsert("object");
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

  test("a sync that loses a field's label to a create picks a free one", async () => {
    const ws = fixture.owner.workspace;
    const { object } = await getObject(ws, "things");
    await fixture.customer.unsafe(`ALTER TABLE ${fixture.S}.things ADD COLUMN notes text`);
    const [, synced] = await withAppTrigger(
      "attribute",
      fixture.owner.organizationId,
      `PERFORM pg_sleep(${HOLD_S});`,
      async () => {
        const creating = createAttribute(ws, {
          config: {},
          label: "Notes",
          object: object.id,
          type: "text",
        });
        await heldInsert("attribute");
        return await Promise.all([creating, syncDataSource(ws, fixture.dataSourceId)]);
      },
      { timing: "AFTER", when: "NEW.storage = 'overlay'" },
    );
    assert.deepEqual(synced, { added: 1, missing: 0 });
    const { attributes } = await getObject(ws, "things");
    assert.deepEqual(
      attributes.map((attribute) => attribute.label).filter((label) => /^notes/iu.test(label)),
      ["Notes", "Notes (notes)"],
    );
  });
});
