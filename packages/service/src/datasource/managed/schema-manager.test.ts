/**
 * Managed-source DDL against our own database (TEST_POSTGRES_URL, which the test script also
 * exports as POSTGRES_URL for the managed pool). Uses a unique `ws_test_*` schema and drops it.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, describe, test } from "node:test";

import postgres from "postgres";

import { dbSuiteSkip } from "../../testing/db-suite";
import type { ManagedDdlType, ObjectBinding } from "../adapter";
import { closeManagedPool, getManagedPool } from "../pool-cache";
import { createManagedAdapter } from "../postgres/adapter";
import { bindColumn } from "../postgres/type-map";
import { MANAGED_COLUMN_TYPES, managedSchemaManager, managedSchemaName } from "./schema-manager";

const VALIDATION_ERROR = { code: "validation", name: "DataSourceError" };

describe("managedSchemaName", () => {
  test("is deterministic, valid and distinguishes ids that differ only by case", () => {
    const name = managedSchemaName("Org_AbC123xyz");
    assert.equal(name, managedSchemaName("Org_AbC123xyz"));
    assert.match(name, /^ws_[a-z0-9_]{1,40}$/u);
    assert.notEqual(name, managedSchemaName("org_abc123xyz"));
    assert.match(managedSchemaName("x".repeat(200)), /^ws_[a-z0-9_]{1,40}$/u);
    assert.match(managedSchemaName("---"), /^ws_[0-9a-f]{12}$/u);
  });
});

describe("schema manager validation", () => {
  test("rejects names outside the patterns before touching the database", async () => {
    await assert.rejects(managedSchemaManager.ensureSchema("public"), VALIDATION_ERROR);
    await assert.rejects(
      managedSchemaManager.ensureSchema('ws_x"; DROP SCHEMA public; --'),
      VALIDATION_ERROR,
    );
    await assert.rejects(
      managedSchemaManager.createTable({ schema: "ws_ok", table: "People" }),
      VALIDATION_ERROR,
    );
    await assert.rejects(
      managedSchemaManager.addColumn({
        column: "id",
        ddlType: "text",
        references: null,
        schema: "ws_ok",
        table: "people",
      }),
      VALIDATION_ERROR,
    );
    await assert.rejects(
      managedSchemaManager.dropColumn({ column: "updated_at", schema: "ws_ok", table: "people" }),
      VALIDATION_ERROR,
    );
    await assert.rejects(
      managedSchemaManager.addColumn({
        column: "owner_id",
        ddlType: "uuid",
        references: { column: "id", schema: "public", table: "user" },
        schema: "ws_ok",
        table: "people",
      }),
      VALIDATION_ERROR,
    );
  });
});

describe("schema manager (integration)", { skip: dbSuiteSkip }, () => {
  const schema = `ws_test_${randomBytes(6).toString("hex")}`;
  const admin = postgres(process.env.TEST_POSTGRES_URL ?? "", { max: 1, onnotice: () => null });

  const columnsOf = async (table: string) => {
    const rows = await admin.unsafe(
      `SELECT column_name::text AS name, udt_name::text AS udt FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
      [schema, table],
    );
    return rows.map((row) => `${String(row.name)}:${String(row.udt)}`);
  };

  const binding = (table: string, columns: [string, ManagedDdlType][]): ObjectBinding => ({
    columns: [
      bindColumn({ isArray: false, name: "id", pgType: "uuid" }),
      bindColumn({ isArray: false, name: "created_at", pgType: "timestamptz" }),
      bindColumn({ isArray: false, name: "updated_at", pgType: "timestamptz" }),
      ...columns.map(([name, ddlType]) => bindColumn({ name, ...MANAGED_COLUMN_TYPES[ddlType] })),
    ],
    primaryKey: ["id"],
    schema,
    table,
  });

  after(async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
    await closeManagedPool();
  });

  test("creates schemas, tables and columns idempotently", async () => {
    await managedSchemaManager.ensureSchema(schema);
    await managedSchemaManager.ensureSchema(schema);
    await managedSchemaManager.createTable({ schema, table: "companies" });
    await managedSchemaManager.createTable({ schema, table: "people" });
    await managedSchemaManager.createTable({ schema, table: "people" });
    await managedSchemaManager.addColumn({
      column: "name",
      ddlType: "text",
      references: null,
      schema,
      table: "companies",
    });
    for (const [column, ddlType] of [
      ["name", "text"],
      ["tags", "text[]"],
      ["score", "smallint"],
      ["active", "boolean"],
      ["born", "date"],
      ["meta", "jsonb"],
      ["revenue", "numeric"],
      ["seen_at", "timestamptz"],
    ] as const) {
      await managedSchemaManager.addColumn({
        column,
        ddlType,
        references: null,
        schema,
        table: "people",
      });
    }
    await managedSchemaManager.addColumn({
      column: "company_id",
      ddlType: "uuid",
      references: { column: "id", schema, table: "companies" },
      schema,
      table: "people",
    });
    await managedSchemaManager.addColumn({
      column: "name",
      ddlType: "text",
      references: null,
      schema,
      table: "people",
    });
    assert.deepEqual(await columnsOf("people"), [
      "id:uuid",
      "created_at:timestamptz",
      "updated_at:timestamptz",
      "name:text",
      "tags:_text",
      "score:int2",
      "active:bool",
      "born:date",
      "meta:jsonb",
      "revenue:numeric",
      "seen_at:timestamptz",
      "company_id:uuid",
    ]);
  });

  test("managed tables work through the managed adapter", async () => {
    const adapter = createManagedAdapter((transaction) => transaction());
    const companies = binding("companies", [["name", "text"]]);
    const people = binding("people", [
      ["name", "text"],
      ["tags", "text[]"],
      ["score", "smallint"],
      ["company_id", "uuid"],
    ]);
    const [company] = await adapter.insert(companies, [{ name: "Acme" }]);
    assert.ok(company?.row.id);
    const [person] = await adapter.insert(people, [
      { company_id: company.row.id, name: "Ada", score: 5, tags: ["vip"] },
    ]);
    assert.ok(person?.row.id);
    assert.match(String(person.row.values.created_at), /^\d{4}-\d{2}-\d{2}T.+Z$/u);
    const before = String(person.row.values.updated_at);
    const {
      rows: [updated],
    } = await adapter.updateMany(people, [{ recordId: person.row.id, values: { name: "Ada L." } }]);
    assert.equal(updated?.values.name, "Ada L.");
    assert.ok(String(updated?.values.updated_at) > before, "updated_at is bumped by the trigger");

    const removed = await adapter.delete(companies, [company.row.id]);
    assert.equal(removed.count, 1);
    const [orphan] = await adapter.getMany(people, [person.row.id], ["company_id"]);
    assert.equal(orphan?.values.company_id, null, "ON DELETE SET NULL");
    // Closing the managed adapter leaves the shared pool open.
    const pool = getManagedPool();
    await adapter.close();
    assert.equal(getManagedPool(), pool);
    await pool`SELECT 1`;
  });

  test("drops columns and tables", async () => {
    await managedSchemaManager.dropColumn({ column: "tags", schema, table: "people" });
    await managedSchemaManager.dropColumn({ column: "tags", schema, table: "people" });
    const peopleColumns = await columnsOf("people");
    assert.equal(peopleColumns.includes("tags:_text"), false);
    await managedSchemaManager.dropTable({ schema, table: "companies" });
    await managedSchemaManager.dropTable({ schema, table: "companies" });
    assert.deepEqual(await columnsOf("companies"), []);
    const remaining = await columnsOf("people");
    assert.ok(remaining.includes("company_id:uuid"), "referencing column survives");
  });
});
