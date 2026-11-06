// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { customerConnection, customerDatabaseUrl } from "../testing/connected-source";
import { dbSuiteSkip } from "../testing/db-suite";
import { hasCode } from "../testing/errors";
import type { TestWorkspace } from "../testing/workspace-fixture";
import {
  bootstrapTestWorkspace,
  closeTestPools,
  createTestWorkspace,
} from "../testing/workspace-fixture";
import { createAttribute } from "./attributes";
import {
  createDataSource,
  deleteDataSource,
  introspectDataSource,
  listDataSources,
  updateDataSource,
} from "./data-sources";
import { importTables, syncDataSource } from "./import";
import { getObject, listObjects, updateObject } from "./objects";
import { getRecord, listRecordEvents, listRecords, updateRecord } from "./records";
import { createRecord, readBackOf } from "../testing/records";

/**
 * A connected ("bring your own") Postgres end to end: connect, introspect, import, read and
 * write through the record service, overlay attributes, read-only mode, sync and disconnect.
 * The customer database is TEST_DATASOURCE_URL (e.g. a scratch `crm_demo`) or, failing that,
 * TEST_POSTGRES_URL; the fixture lives in a throwaway schema dropped afterwards.
 */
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

const attributeOf = (object: ObjectWithSchema, columnName: string) => {
  const found = object.attributes.find((candidate) => candidate.columnName === columnName);
  assert.ok(found, `attribute for ${columnName}`);
  return found;
};

describe("connected Postgres data source", { skip: dbSuiteSkip }, () => {
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  let fixture: TestWorkspace;
  let dataSourceId = "";
  let contacts: ObjectWithSchema;
  let accounts: ObjectWithSchema;

  const connection = customerConnection(schema);

  before(async () => {
    await customer.unsafe(FIXTURE);
    fixture = await createTestWorkspace();
    await bootstrapTestWorkspace(fixture.organizationId);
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
      dataSources.map((source) => [source.kind, "secrets" in source]),
      [
        ["managed", false],
        ["postgres", false],
      ],
    );
    const stored = await db.query.dataSource.findFirst({ where: { id: dataSourceId } });
    assert.equal("password" in (stored?.connection ?? {}), false);
    if (password !== "") {
      assert.match(stored?.secrets ?? "", /^v1\./u);
      assert.equal(stored?.secrets?.includes(password), false);
    }
  });

  test("introspects the exposed schema", async () => {
    const { tables } = await introspectDataSource(fixture.workspace, { dataSource: dataSourceId });
    assert.deepEqual(tables.map((table) => [table.name, table.importedObjectId]).toSorted(), [
      ["accounts", null],
      ["audit_log", null],
      ["contacts", null],
    ]);
    const contactsTable = tables.find((table) => table.name === "contacts");
    const accountColumn = contactsTable?.columns.find((column) => column.name === "account_id");
    assert.deepEqual(accountColumn?.references, { column: "id", schema, table: "accounts" });
  });

  test("imports tables as objects with typed attributes and references", async () => {
    const tables = ["accounts", "contacts", "audit_log"].map((table) => ({ schema, table }));
    const { objects } = await importTables(fixture.workspace, { dataSource: dataSourceId, tables });
    assert.deepEqual(
      objects.map((object) => object.slug),
      ["accounts", "contacts", "audit_log"],
    );
    const again = await importTables(fixture.workspace, { dataSource: dataSourceId, tables });
    assert.deepEqual(
      again.objects.map((object) => object.id),
      objects.map((object) => object.id),
    );

    accounts = await getObject(fixture.workspace, "accounts");
    contacts = await getObject(fixture.workspace, "contacts");
    assert.equal(contacts.object.origin, "introspected");
    assert.deepEqual(contacts.object.primaryKey, ["id"]);
    assert.equal(contacts.object.labelAttributeId, attributeOf(contacts, "full_name").id);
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
    assert.equal(auditLog.object.canInsert, false);

    const { tables: introspected } = await introspectDataSource(fixture.workspace, {
      dataSource: dataSourceId,
    });
    assert.ok(introspected.every((table) => table.importedObjectId !== null));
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
    const { events } = await listRecordEvents(fixture.workspace, {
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

  test("adds overlay attributes without touching the customer's table", async () => {
    const { attribute } = await createAttribute(fixture.workspace, {
      config: {},
      label: "Owner note",
      object: contacts.object.id,
      type: "text",
    });
    assert.equal(attribute.storage, "overlay");
    const page = await listRecords(fixture.workspace, { object: "contacts" });
    const eli = page.rows.find(
      (row) => row.values[attributeOf(contacts, "full_name").id] === "Eli Moss",
    );
    assert.ok(eli);
    await updateRecord(fixture.workspace, {
      object: "contacts",
      recordId: eli.id,
      values: { [attribute.id]: "Renewal call in May" },
    });
    const matches = await listRecords(fixture.workspace, {
      filter: {
        conditions: [{ attributeId: attribute.id, operator: "iLike", value: "renewal" }],
        join: "and",
      },
      object: "contacts",
    });
    assert.deepEqual(
      matches.rows.map((row) => [row.id, row.values[attribute.id]]),
      [[eli.id, "Renewal call in May"]],
    );
    const columns = await customer.unsafe(
      "SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'contacts'",
      [schema],
    );
    assert.equal(columns[0]?.n, 7);
  });

  test("a read-only source refuses column writes but keeps overlay edits", async () => {
    const previous = await db.query.dataSource.findFirst({ where: { id: dataSourceId } });
    await updateDataSource(fixture.workspace, {
      accessMode: "read_only",
      dataSource: dataSourceId,
    });
    const current = await db.query.dataSource.findFirst({ where: { id: dataSourceId } });
    // Each call opens the source with its access mode: the connection and its pool stay as they
    // were.
    assert.equal(current?.secretVersion, previous?.secretVersion);
    assert.equal(current?.secrets, previous?.secrets);

    const readOnly = await getObject(fixture.workspace, "contacts");
    assert.equal(readOnly.object.canUpdate, false);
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
    const note = readOnly.attributes.find((candidate) => candidate.slug === "owner_note");
    assert.ok(note);
    const { record } = await updateRecord(fixture.workspace, {
      object: "contacts",
      recordId: first.id,
      values: { [note.id]: "Still editable" },
    });
    assert.equal(readBackOf(record).values[note.id], "Still editable");
  });

  test("lists keyless tables without making their rows addressable", async () => {
    const page = await listRecords(fixture.workspace, { object: "audit_log" });
    assert.equal(page.rows.length, 2);
    assert.ok(page.rows.every((row) => row.id.startsWith("~")));
    await assert.rejects(
      getRecord(fixture.workspace, { object: "audit_log", recordId: page.rows[0]?.id ?? "" }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("designating a key makes a keyless table addressable", async () => {
    const auditLog = await getObject(fixture.workspace, "audit_log");
    const { object } = await updateObject(fixture.workspace, {
      object: auditLog.object.id,
      primaryKey: ["at", "message"],
    });
    assert.deepEqual(object.primaryKey, ["at", "message"]);
    const keyed = await getObject(fixture.workspace, "audit_log");
    assert.deepEqual(
      keyed.attributes.filter((row) => row.isPrimaryKey).map((row) => row.columnName),
      ["at", "message"],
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
    await assert.rejects(
      updateObject(fixture.workspace, { object: auditLog.object.id, primaryKey: ["nope"] }),
      hasCode("BAD_REQUEST"),
    );
  });

  test("sync turns a select whose CHECK list was dropped back into plain text", async () => {
    const imported = await getObject(fixture.workspace, "contacts");
    assert.equal(attributeOf(imported, "status").type, "select");
    await customer.unsafe(`ALTER TABLE ${S}.contacts DROP CONSTRAINT contacts_status_check`);
    await syncDataSource(fixture.workspace, dataSourceId);
    const synced = await getObject(fixture.workspace, "contacts");
    const status = attributeOf(synced, "status");
    assert.equal(status.type, "text");
    assert.equal(status.config.options, undefined);
    const tier = attributeOf(await getObject(fixture.workspace, "accounts"), "tier");
    assert.equal(tier.type, "select", "an enum keeps its options");
    await updateDataSource(fixture.workspace, {
      accessMode: "read_write",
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
    assert.equal(readBackOf(record).values[status.id], "waiting");
  });

  test("sync adds new columns and flags vanished ones", async () => {
    await customer.unsafe(
      `ALTER TABLE ${S}.contacts ADD COLUMN phone text; ALTER TABLE ${S}.contacts DROP COLUMN tags`,
    );
    assert.deepEqual(await syncDataSource(fixture.workspace, dataSourceId), {
      added: 1,
      missing: 1,
    });
    const synced = await getObject(fixture.workspace, "contacts");
    assert.equal(attributeOf(synced, "tags").drift, "missing");
    assert.equal(attributeOf(synced, "phone").type, "phone");
    const page = await listRecords(fixture.workspace, { object: "contacts" });
    assert.equal(page.rows.length, 3);
  });

  test("sync relinks a foreign key moved to another table and links a new one", async () => {
    await customer.unsafe(
      `CREATE TABLE ${S}.regions (id int PRIMARY KEY, name text); INSERT INTO ${S}.regions VALUES (1, 'North'), (2, 'South')`,
    );
    await importTables(fixture.workspace, {
      dataSource: dataSourceId,
      tables: [{ schema, table: "regions" }],
    });
    const regions = await getObject(fixture.workspace, "regions");
    // In one sync the old reference is unlinked, then the column is linked to its new target.
    await customer.unsafe(
      `ALTER TABLE ${S}.contacts DROP CONSTRAINT contacts_account_id_fkey;
ALTER TABLE ${S}.contacts ADD FOREIGN KEY (account_id) REFERENCES ${S}.regions (id);
ALTER TABLE ${S}.contacts ADD COLUMN region_id int REFERENCES ${S}.regions (id);`,
    );
    assert.deepEqual(await syncDataSource(fixture.workspace, dataSourceId), {
      added: 1,
      missing: 1,
    });
    const synced = await getObject(fixture.workspace, "contacts");
    for (const column of ["account_id", "region_id"]) {
      const reference = attributeOf(synced, column);
      assert.equal(reference.type, "record_reference", column);
      assert.equal(reference.config.reference?.targetObjectId, regions.object.id, column);
    }
  });

  test("disconnecting removes the metadata, never the data", async () => {
    await deleteDataSource(fixture.workspace, dataSourceId);
    const { objects } = await listObjects(fixture.workspace);
    assert.deepEqual(
      objects.map((object) => object.origin),
      ["managed", "managed", "managed"],
    );
    const [count] = await customer.unsafe(`SELECT count(*)::int AS n FROM ${S}.contacts`);
    assert.equal(count?.n, 3);
  });
});
