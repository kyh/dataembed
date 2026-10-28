// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { getManagedPool } from "../datasource/pool-cache";
import { alterSharedTable } from "../testing/app-trigger";
import type { ConnectedFixture } from "../testing/connected-source";
import { connectedSuiteSkip, createConnectedFixture } from "../testing/connected-source";
import { closeTestPools } from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import { importTables, syncDataSource } from "./import";
import { createObject, getObject, listObjects } from "./objects";

/**
 * Import and sync pick free names (`import.ts`) from what is taken when they start; a create of
 * the same name committing while they run takes it first. Each such create is held open here by
 * a trigger on our database (sleeping after its row's insert, for this workspace only), so the
 * import or sync meets its row in the unique index, waits, and loses the race.
 */
const HOLD_S = 1.5;

/** Runs `work` while inserts of the workspace's `table` rows `where` holds sleep `HOLD_S`. */
const withSlowInsert = async <T>(
  table: "attribute" | "object",
  where: string,
  work: () => Promise<T>,
) => {
  const name = `test_slow_${table}_${randomBytes(4).toString("hex")}`;
  const app = getManagedPool();
  await app.unsafe(
    `CREATE FUNCTION public.${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(${HOLD_S}); RETURN NEW; END $$`,
  );
  await alterSharedTable(
    `CREATE TRIGGER ${name} AFTER INSERT ON public.${table} FOR EACH ROW WHEN (${where}) EXECUTE FUNCTION public.${name}()`,
  );
  try {
    return await work();
  } finally {
    await alterSharedTable(`DROP TRIGGER IF EXISTS ${name} ON public.${table}`);
    await app.unsafe(`DROP FUNCTION IF EXISTS public.${name}()`);
  }
};

describe("import and sync racing a create of the same name", { skip: connectedSuiteSkip }, () => {
  let fixture: ConnectedFixture;

  before(async () => {
    fixture = await createConnectedFixture(
      (S) => `CREATE TABLE ${S}.gadgets (id int PRIMARY KEY, name text);
CREATE TABLE ${S}.things (id int PRIMARY KEY, name text);`,
      ["things"],
    );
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
    await listObjects(ws);
    const [created, imported] = await withSlowInsert(
      "object",
      `NEW.organization_id = '${fixture.owner.organizationId}' AND NEW.origin = 'managed'`,
      async () => {
        const creating = createObject(ws, {
          icon: "box",
          labelPlural: "Gadgets",
          labelSingular: "Gadget",
          slug: "gadgets",
        });
        await sleep(400);
        const importing = importTables(ws, {
          dataSource: fixture.dataSourceId,
          tables: [{ schema: fixture.schema, table: "gadgets" }],
        });
        return await Promise.all([creating, importing]);
      },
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
    const [, synced] = await withSlowInsert(
      "attribute",
      `NEW.organization_id = '${fixture.owner.organizationId}' AND NEW.storage = 'overlay'`,
      async () => {
        const creating = createAttribute(ws, {
          config: {},
          label: "Notes",
          object: object.id,
          type: "text",
        });
        await sleep(400);
        return await Promise.all([creating, syncDataSource(ws, fixture.dataSourceId)]);
      },
    );
    assert.deepEqual(synced, { added: 1, missing: 0 });
    const { attributes } = await getObject(ws, "things");
    assert.deepEqual(
      attributes.map((attribute) => attribute.label).filter((label) => /^notes/iu.test(label)),
      ["Notes", "Notes (notes)"],
    );
  });
});
