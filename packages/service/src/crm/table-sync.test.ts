import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { customerConnection, customerDatabaseUrl } from "../testing/customer-database";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import { holdObject, waiterOn } from "../testing/row-locks";
import type { TestWorkspace } from "../testing/workspace.fixture";
import {
  closeTestPools,
  connectSalesSample,
  createTestWorkspace,
} from "../testing/workspace.fixture";
import {
  createDataSource,
  deleteDataSource,
  listDataSources,
  syncDataSourceRef,
  updateConnection,
} from "./data-sources";
import { updateAttribute } from "./attributes";
import { describeWorkspace } from "./describe";
import { getObject, listObjects, setObjectKey } from "./objects";
import { getRecord, listRecords, updateRecord } from "./records";
import { applySchemaChange } from "./schema-ops";
import { attributeOf, createRecord, recordTimeline } from "../testing/records";

const schema = `crm_it_${randomBytes(4).toString("hex")}`;
const S = `"${schema}"`;

const FIXTURE = `
CREATE SCHEMA ${S};
CREATE TYPE ${S}.tier AS ENUM ('free', 'pro', 'enterprise');
CREATE TABLE ${S}.accounts (
  id serial PRIMARY KEY,
  name text NOT NULL,
  website text,
  tier ${S}.tier NOT NULL DEFAULT 'free',
  arr numeric
);
CREATE TABLE ${S}.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  email text,
  account_id int REFERENCES ${S}.accounts (id),
  status text CHECK (status IN ('active', 'churned')),
  tags text[],
  name_length int GENERATED ALWAYS AS (length(full_name)) STORED
);
COMMENT ON COLUMN ${S}.contacts.full_name IS 'Name as the contact writes it';
CREATE TABLE ${S}.audit_log (at timestamptz NOT NULL DEFAULT now(), message text);
INSERT INTO ${S}.accounts (name, website, tier, arr) VALUES
  ('Northwind', 'northwind.example', 'pro', 120000),
  ('Contoso', 'contoso.example', 'enterprise', 990000);
INSERT INTO ${S}.contacts (full_name, email, account_id, status, tags) VALUES
  ('Dana Cruz', 'dana@northwind.example', 1, 'active', '{vip}'),
  ('Eli Moss', 'eli@contoso.example', 2, 'churned', NULL),
  ('Fay Lin', NULL, 1, 'active', '{}');
INSERT INTO ${S}.audit_log (message) VALUES ('imported'), ('synced');
`;

const promptedFieldsOf = (objectId: string) =>
  db.query.attribute.findMany({
    columns: { config: true, type: true, updatedAt: true },
    orderBy: { columnName: "asc" },
    where: { columnName: { in: ["plan_code", "tier"] }, objectId },
  });

describe("connected Postgres data source", { skip: dbSuiteSkip }, () => {
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  let fixture: TestWorkspace;
  let dataSourceId = "";
  let contacts: ObjectWithSchema;
  let accounts: ObjectWithSchema;

  const connection = customerConnection(schema);

  const schemaChangedAt = async () => {
    const { dataSources } = await listDataSources(fixture.workspace);

    return dataSources.find((source) => source.id === dataSourceId)?.schemaChangedAt;
  };

  before(async () => {
    await customer.unsafe(FIXTURE);
    fixture = await createTestWorkspace();
    await connectSalesSample(fixture.organizationId);
  });

  after(async () => {
    await fixture.remove();
    await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await customer.end();
    await closeTestPools();
  });

  test("refuses a connection that doesn't work", async () => {
    await assert.rejects(
      createDataSource(fixture.workspace, {
        ...connection,
        connection: {
          ...connection.connection,
          password: `${connection.connection.password}-wrong`,
        },
        name: "Wrong password",
      }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("connects with the password sealed and never returned", async () => {
    const { dataSource } = await createDataSource(fixture.workspace, {
      ...connection,
      name: "CRM demo",
    });

    dataSourceId = dataSource.id;
    const { password } = connection.connection;
    assert.equal(dataSource.secretsSet, password !== "");
    assert.equal("secrets" in dataSource, false);
    assert.equal("password" in (dataSource.connection ?? {}), false);
    const { dataSources } = await listDataSources(fixture.workspace);
    assert.deepEqual(
      dataSources.map((source) => [source.name, "secrets" in source]),
      [
        ["Sales", false],
        ["CRM demo", false],
      ],
    );
    const stored = await db.query.dataSource.findFirst({ where: { id: dataSourceId } });
    assert.equal("password" in (stored?.connection ?? {}), false);

    if (password !== "") {
      assert.match(stored?.secrets ?? "", /^\$ba\$1\$/u);
      assert.equal(stored?.secrets?.includes(password), false);
    }
  });

  test("connecting makes every table an object, with typed attributes and references", async () => {
    const { objects } = await listObjects(fixture.workspace);
    const ofSource = objects.filter((object) => object.dataSourceId === dataSourceId);
    assert.deepEqual(ofSource.map((object) => object.slug).toSorted(), [
      "accounts",
      "audit_log",
      "contacts",
    ]);

    const writtenAt = () =>
      db.query.crmObject.findMany({
        columns: { id: true, updatedAt: true },
        orderBy: { id: "asc" },
        where: { dataSourceId },
      });

    const synced = await writtenAt();
    const changedAt = await schemaChangedAt();
    const { schemaVersion } = await listObjects(fixture.workspace);
    assert.notEqual(changedAt, null, "the first sync changed the objects");
    assert.deepEqual(await syncDataSourceRef(fixture.workspace, dataSourceId), {
      added: 0,
      missing: 0,
      tables: 0,
    });
    assert.deepEqual(await writtenAt(), synced, "a sync that changes nothing writes no object");
    assert.equal(await schemaChangedAt(), changedAt, "nor says it changed them");
    const again = await listObjects(fixture.workspace);
    assert.equal(again.schemaVersion, schemaVersion);
    assert.deepEqual(
      again.objects.filter((object) => object.dataSourceId === dataSourceId).map(({ id }) => id),
      ofSource.map(({ id }) => id),
    );

    accounts = await getObject(fixture.workspace, "accounts");
    contacts = await getObject(fixture.workspace, "contacts");
    assert.deepEqual(
      contacts.views.map((view) => view.name),
      ["All contacts"],
      "a connected source's first sync applies no sample presets",
    );
    assert.deepEqual(contacts.object.primaryKey, ["id"]);
    assert.equal(contacts.object.labelAttributeId, attributeOf(contacts, "full_name").id);
    assert.deepEqual(
      contacts.attributes.slice(0, 3).map((row) => row.columnName),
      ["full_name", "id", "email"],
      "the label leads, the other columns keep the table's order",
    );
    assert.equal(attributeOf(contacts, "full_name").description, "Name as the contact writes it");
    assert.equal(attributeOf(contacts, "email").type, "email");
    assert.equal(attributeOf(contacts, "tags").type, "multi_select");
    assert.equal(attributeOf(contacts, "name_length").isReadOnly, true);
    assert.deepEqual(
      attributeOf(contacts, "status").config.options?.map((option) => option.value),
      ["active", "churned"],
    );
    const reference = attributeOf(contacts, "account_id");
    assert.equal(reference.type, "record_reference");
    assert.equal(reference.config.reference?.targetObjectId, accounts.object.id);
    assert.equal(attributeOf(accounts, "tier").type, "select");
    assert.deepEqual(
      attributeOf(accounts, "tier").config.options?.map((option) => option.color),
      ["blue", "green", "amber"],
      "an enum's values take the colors new options take, in turn",
    );
    assert.equal(attributeOf(accounts, "arr").type, "currency");
    assert.equal(attributeOf(accounts, "website").type, "url");

    const auditLog = await getObject(fixture.workspace, "audit_log");
    assert.equal(auditLog.object.primaryKey, null);
    assert.equal(
      auditLog.object.writeAccess.insert.allowed ? null : auditLog.object.writeAccess.insert.reason,
      "no_key",
    );
  });

  test("reads and writes the customer's rows through the record service", async () => {
    const fullName = attributeOf(contacts, "full_name").id;
    const status = attributeOf(contacts, "status").id;

    const page = await listRecords(fixture.workspace, {
      object: "contacts",
      sorts: [{ attributeId: fullName, direction: "asc" }],
    });

    assert.deepEqual(
      page.rows.map((row) => row.values[fullName]),
      ["Dana Cruz", "Eli Moss", "Fay Lin"],
    );
    assert.deepEqual(page.referenceLabels[accounts.object.id], {
      "1": "Northwind",
      "2": "Contoso",
    });

    const enterprise = await listRecords(fixture.workspace, {
      filter: {
        conditions: [
          {
            attributeId: attributeOf(accounts, "tier").id,
            operator: "inArray",
            value: ["enterprise"],
          },
        ],
        join: "and",
      },
      object: "accounts",
    });

    assert.deepEqual(
      enterprise.rows.map((row) => row.id),
      ["2"],
    );

    const [dana] = page.rows;
    assert.ok(dana);
    await updateRecord(fixture.workspace, {
      object: "contacts",
      recordId: dana.id,
      values: { [status]: "churned" },
    });

    const [stored] = await customer.unsafe(`SELECT status FROM ${S}.contacts WHERE id = $1`, [
      dana.id,
    ]);

    assert.equal(stored?.status, "churned");

    const events = await recordTimeline(fixture.workspace, {
      limit: 5,
      object: "contacts",
      recordId: dana.id,
    });

    assert.deepEqual(events[0]?.changes, [
      { after: "churned", attributeId: status, before: "active" },
    ]);

    await assert.rejects(
      updateRecord(fixture.workspace, {
        object: "contacts",
        recordId: dana.id,
        values: { [status]: "paused" },
      }),
      hasCode("BAD_REQUEST"),
    );

    const { record } = await createRecord(fixture.workspace, {
      object: "accounts",
      values: { [attributeOf(accounts, "name").id]: "Fabrikam" },
    });

    const [inserted] = await customer.unsafe(
      `SELECT name, tier::text AS tier FROM ${S}.accounts WHERE id = $1`,
      [Number(record.id)],
    );

    assert.deepEqual({ ...inserted }, { name: "Fabrikam", tier: "free" });
  });

  test("a read-only source refuses writes", async () => {
    await updateConnection(fixture.workspace, {
      accessMode: "read_only",
      connection: connection.connection,
      dataSource: dataSourceId,
    });

    const readOnly = await getObject(fixture.workspace, "contacts");
    assert.equal(
      readOnly.object.writeAccess.update.allowed ? null : readOnly.object.writeAccess.update.reason,
      "source_read_only",
    );
    const page = await listRecords(fixture.workspace, { limit: 1, object: "contacts" });
    const [first] = page.rows;
    assert.ok(first);
    await assert.rejects(
      updateRecord(fixture.workspace, {
        object: "contacts",
        recordId: first.id,
        values: { [attributeOf(contacts, "email").id]: "new@example.com" },
      }),
      hasCode("FORBIDDEN"),
    );
  });

  test("lists keyless tables without making their rows addressable", async () => {
    const page = await listRecords(fixture.workspace, { object: "audit_log" });
    assert.equal(page.rows.length, 2);
    assert.ok(page.rows.every((row) => row.id.startsWith("~")));
    await assert.rejects(
      getRecord(fixture.workspace, { object: "audit_log", recordId: page.rows[0]?.id ?? "" }),
      hasCode(
        "BAD_REQUEST",
        "Audit log has no key, so its records can be listed but not opened or changed until an owner or admin sets one.",
      ),
    );

    const {
      objects: [described],
    } = await describeWorkspace(fixture.workspace, { object: "audit_log" });

    assert.equal(described?.keyless, true);
    assert.equal(described !== undefined && "note" in described, false);
  });

  test("identical keyless rows on two pages keep apart ids", async () => {
    await customer.unsafe(
      `INSERT INTO ${S}.audit_log SELECT * FROM ${S}.audit_log WHERE message = 'imported'`,
    );

    try {
      const first = await listRecords(fixture.workspace, { limit: 1, object: "audit_log" });
      assert.ok(first.nextCursor);

      const second = await listRecords(fixture.workspace, {
        cursor: first.nextCursor,
        limit: 1,
        object: "audit_log",
      });

      assert.deepEqual(second.rows[0]?.values, first.rows[0]?.values);
      assert.notEqual(second.rows[0]?.id, first.rows[0]?.id);
    } finally {
      await customer.unsafe(
        `DELETE FROM ${S}.audit_log WHERE ctid IN (SELECT ctid FROM ${S}.audit_log WHERE message = 'imported' LIMIT 1)`,
      );
    }
  });

  test("designating a key makes a keyless table addressable", async () => {
    const auditLog = await getObject(fixture.workspace, "audit_log");
    await assert.rejects(
      setObjectKey(fixture.workspace, { object: auditLog.object.id, primaryKey: ["nope"] }),
      hasCode("BAD_REQUEST", /"nope" is not a column of this object/u),
    );

    const { object } = await setObjectKey(fixture.workspace, {
      object: auditLog.object.id,
      primaryKey: ["at", "message"],
    });

    assert.deepEqual(object.primaryKey, ["at", "message"]);
    const keyed = await getObject(fixture.workspace, "audit_log");
    assert.deepEqual(
      keyed.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      ["message", "at"],
    );
    const page = await listRecords(fixture.workspace, { object: "audit_log" });
    const [first] = page.rows;
    assert.ok(first);
    assert.equal(JSON.parse(first.id).length, 2);

    const { record } = await getRecord(fixture.workspace, {
      object: "audit_log",
      recordId: first.id,
    });

    assert.deepEqual(record.values, first.values);
  });

  test("sync turns a select whose CHECK list was dropped back into plain text", async () => {
    const imported = await getObject(fixture.workspace, "contacts");
    assert.equal(attributeOf(imported, "status").type, "select");
    await customer.unsafe(`ALTER TABLE ${S}.contacts DROP CONSTRAINT contacts_status_check`);
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const synced = await getObject(fixture.workspace, "contacts");
    const status = attributeOf(synced, "status");
    assert.equal(status.type, "text");
    assert.equal(status.config.options, undefined);
    const tier = attributeOf(await getObject(fixture.workspace, "accounts"), "tier");
    assert.equal(tier.type, "select", "an enum keeps its options");
    await updateConnection(fixture.workspace, {
      accessMode: "read_write",
      connection: connection.connection,
      dataSource: dataSourceId,
    });
    const page = await listRecords(fixture.workspace, { object: "contacts" });
    const [first] = page.rows;
    assert.ok(first);

    const { record } = await updateRecord(fixture.workspace, {
      object: "contacts",
      recordId: first.id,
      values: { [status.id]: "waiting" },
    });

    assert.equal(record.values[status.id], "waiting");
  });

  test("sync adds new columns and flags vanished ones", async () => {
    const unchangedAt = await schemaChangedAt();
    const { schemaVersion } = await listObjects(fixture.workspace);
    await customer.unsafe(
      `ALTER TABLE ${S}.contacts ADD COLUMN phone text; ALTER TABLE ${S}.contacts DROP COLUMN tags`,
    );
    assert.deepEqual(await syncDataSourceRef(fixture.workspace, dataSourceId), {
      added: 1,
      missing: 1,
      tables: 0,
    });
    const changedAt = await schemaChangedAt();
    assert.notEqual(changedAt, unchangedAt, "the sync says it changed the fields");
    const listed = await listObjects(fixture.workspace);
    assert.notEqual(listed.schemaVersion, schemaVersion);
    const synced = await getObject(fixture.workspace, "contacts");
    assert.equal(attributeOf(synced, "tags").drift, "missing");
    assert.equal(attributeOf(synced, "phone").type, "phone");
    const page = await listRecords(fixture.workspace, { object: "contacts" });
    assert.equal(page.rows.length, 3);
    assert.deepEqual(
      await syncDataSourceRef(fixture.workspace, dataSourceId),
      { added: 0, missing: 0, tables: 0 },
      "a field already flagged isn't counted again",
    );
    assert.equal(await schemaChangedAt(), changedAt, "nor changed again");
  });

  test("sync relinks a foreign key moved to another table and links a new one", async () => {
    await customer.unsafe(
      `CREATE TABLE ${S}.regions (id int PRIMARY KEY, name text); INSERT INTO ${S}.regions VALUES (1, 'North'), (2, 'South')`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const regions = await getObject(fixture.workspace, "regions");
    await customer.unsafe(
      `ALTER TABLE ${S}.contacts DROP CONSTRAINT contacts_account_id_fkey;
ALTER TABLE ${S}.contacts ADD FOREIGN KEY (account_id) REFERENCES ${S}.regions (id);
ALTER TABLE ${S}.contacts ADD COLUMN region_id int REFERENCES ${S}.regions (id);`,
    );
    assert.deepEqual(await syncDataSourceRef(fixture.workspace, dataSourceId), {
      added: 1,
      missing: 0,
      tables: 0,
    });
    const synced = await getObject(fixture.workspace, "contacts");

    for (const column of ["account_id", "region_id"]) {
      const reference = attributeOf(synced, column);
      assert.equal(reference.type, "record_reference", column);
      assert.equal(reference.config.reference?.targetObjectId, regions.object.id, column);
    }
  });

  test("sync turns a reference whose foreign key was dropped back into its plain type", async () => {
    await customer.unsafe(`ALTER TABLE ${S}.contacts DROP CONSTRAINT contacts_region_id_fkey`);
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const regionId = attributeOf(await getObject(fixture.workspace, "contacts"), "region_id");
    assert.equal(regionId.type, "number");
    assert.deepEqual(regionId.config, {});
  });

  test("sync records a key a keyless table gained, and links references to it; a key stays", async () => {
    await customer.unsafe(
      `CREATE TABLE ${S}.plans (code text NOT NULL, name text); INSERT INTO ${S}.plans VALUES ('pro', 'Pro')`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const keyless = await getObject(fixture.workspace, "plans");
    assert.equal(keyless.object.primaryKey, null);
    await customer.unsafe(
      `ALTER TABLE ${S}.plans ADD PRIMARY KEY (code);
ALTER TABLE ${S}.accounts ADD COLUMN plan_code text REFERENCES ${S}.plans (code);
ALTER TABLE ${S}.audit_log ADD COLUMN id serial PRIMARY KEY;`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const plans = await getObject(fixture.workspace, "plans");
    assert.deepEqual(plans.object.primaryKey, ["code"]);
    assert.deepEqual(
      plans.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      ["code"],
    );
    const { record } = await getRecord(fixture.workspace, { object: "plans", recordId: "pro" });
    assert.equal(record.values[attributeOf(plans, "name").id], "Pro");
    const planCode = attributeOf(await getObject(fixture.workspace, "accounts"), "plan_code");
    assert.equal(planCode.type, "record_reference");
    assert.equal(planCode.config.reference?.targetObjectId, plans.object.id);
    const auditLog = await getObject(fixture.workspace, "audit_log");
    assert.deepEqual(auditLog.object.primaryKey, ["at", "message"], "the designated key stays");
    assert.deepEqual(
      auditLog.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      ["message", "at"],
    );
  });

  test("sync keeps the AI fill prompt a person saved on a reference and an enum select, unwritten", async () => {
    const prompt = { ai: { prompt: "Which plan is {{name}} on?" } };

    for (const field of ["plan_code", "tier"]) {
      await updateAttribute(fixture.workspace, {
        attribute: field,
        config: prompt,
        object: "accounts",
      });
    }

    const saved = await promptedFieldsOf(accounts.object.id);
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    assert.deepEqual(
      await promptedFieldsOf(accounts.object.id),
      saved,
      "neither field is rewritten",
    );
    const synced = await getObject(fixture.workspace, "accounts");
    assert.equal(attributeOf(synced, "plan_code").type, "record_reference");
    assert.deepEqual(attributeOf(synced, "plan_code").config.ai, prompt.ai);
    assert.equal(attributeOf(synced, "tier").type, "select");
    assert.deepEqual(attributeOf(synced, "tier").config.ai, prompt.ai);
  });

  test("a field whose type a person chose keeps it when its column gains a foreign key and loses it", async () => {
    await updateConnection(fixture.workspace, {
      accessMode: "schema_write",
      connection: connection.connection,
      dataSource: dataSourceId,
    });
    await applySchemaChange(fixture.workspace, {
      columns: [{ config: {}, name: "brochure", type: "url" }],
      target: { kind: "object", object: "accounts" },
    });

    const brochureOf = async () => {
      const synced = await getObject(fixture.workspace, "accounts");

      return attributeOf(synced, "brochure");
    };

    const added = await brochureOf();
    assert.equal(added.type, "url");
    await customer.unsafe(
      `ALTER TABLE ${S}.accounts ADD CONSTRAINT accounts_brochure_fkey FOREIGN KEY (brochure) REFERENCES ${S}.plans (code)`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const linked = await brochureOf();
    assert.equal(linked.type, "url");
    assert.equal(linked.config.reference, undefined);
    await customer.unsafe(`ALTER TABLE ${S}.accounts DROP CONSTRAINT accounts_brochure_fkey`);
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const unlinked = await brochureOf();
    assert.equal(unlinked.type, "url");
  });

  test("overlapping syncs take turns, so the later keeps what the earlier linked to a key it found", async () => {
    await customer.unsafe(
      `CREATE TABLE ${S}.levels (code text UNIQUE, name text); INSERT INTO ${S}.levels VALUES ('gold', 'Gold');
ALTER TABLE ${S}.accounts ADD COLUMN level_code text REFERENCES ${S}.levels (code);`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const levels = await getObject(fixture.workspace, "levels");
    assert.equal(levels.object.primaryKey, null);
    await customer.unsafe(`ALTER TABLE ${S}.levels ADD PRIMARY KEY (code)`);

    const { earlier, later } = await db.transaction(async (tx) => {
      const holder = await holdObject(tx, levels.object.id);
      const first = syncDataSourceRef(fixture.workspace, dataSourceId);
      const firstSyncer = await waiterOn(holder);
      const second = syncDataSourceRef(fixture.workspace, dataSourceId);
      await waiterOn(firstSyncer);

      return { earlier: first, later: second };
    });

    await Promise.all([earlier, later]);

    const levelCode = attributeOf(await getObject(fixture.workspace, "accounts"), "level_code");
    assert.equal(levelCode.type, "record_reference");
    assert.equal(levelCode.config.reference?.targetObjectId, levels.object.id);
  });

  test("a key designated while a sync waits for its object stands, and neither deadlocks", async () => {
    await customer.unsafe(
      `CREATE TABLE ${S}.tiers (code text UNIQUE, name text NOT NULL); INSERT INTO ${S}.tiers VALUES ('t1', 'One'), ('t2', 'Two')`,
    );
    await syncDataSourceRef(fixture.workspace, dataSourceId);
    const tiers = await getObject(fixture.workspace, "tiers");
    await customer.unsafe(`ALTER TABLE ${S}.tiers ADD PRIMARY KEY (code)`);

    const { designating, syncing } = await db.transaction(async (tx) => {
      const holder = await holdObject(tx, tiers.object.id);

      const designation = setObjectKey(fixture.workspace, {
        object: tiers.object.id,
        primaryKey: ["name"],
      });

      const designator = await waiterOn(holder);
      const sync = syncDataSourceRef(fixture.workspace, dataSourceId);
      await waiterOn(designator);

      return { designating: designation, syncing: sync };
    });

    await Promise.all([designating, syncing]);

    const keyed = await getObject(fixture.workspace, "tiers");
    assert.deepEqual(keyed.object.primaryKey, ["name"]);
    assert.deepEqual(
      keyed.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      ["name"],
    );
  });

  test("disconnecting removes the metadata, never the data", async () => {
    await deleteDataSource(fixture.workspace, dataSourceId);
    const { objects } = await listObjects(fixture.workspace);
    assert.deepEqual(
      objects.map((object) => object.slug),
      ["companies", "people", "deals"],
    );
    const [count] = await customer.unsafe(`SELECT count(*)::int AS n FROM ${S}.contacts`);
    assert.equal(count?.n, 3);
  });
});
