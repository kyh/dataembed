/**
 * Schema changes: the statements compiled, then (with TEST_POSTGRES_URL) run against a throwaway
 * schema of the customer database and read back as the sync reads them (`introspect`).
 */
import "../../testing/test-env";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type postgres from "postgres";

import {
  closeCustomerAdmin,
  customerAdmin,
  customerEndpoint,
} from "../../testing/customer-database";
import { dbSuiteSkip } from "../../testing/db-suite";
import { DataSourceError } from "../errors";
import type { IntrospectedTableDetail } from "../source";
import type { DdlColumn, DdlTable } from "./ddl";
import { addColumnsStatements, createTableStatements, isKeySourceType } from "./ddl";
import { createExternalSource } from "./open";
import { closeExternalPools } from "./pool-cache";

const textOf = (queries: readonly { params: unknown[]; text: string }[]) =>
  queries.map((query) => {
    assert.deepEqual(query.params, []);
    return query.text;
  });

const addColumn = (table: DdlTable, column: DdlColumn) => addColumnsStatements(table, [column]);

describe("compiling a schema change", () => {
  const table = { schema: "sales", table: "deals" };

  test("columns of plain types: nullable, no default, added in one statement", () => {
    assert.deepEqual(
      textOf(
        addColumnsStatements(table, [
          { kind: "plain", name: "amount", type: "numeric" },
          { kind: "plain", name: "tags", type: "text[]" },
        ]),
      ),
      ['ALTER TABLE "sales"."deals"\n  ADD COLUMN "amount" numeric,\n  ADD COLUMN "tags" text[]'],
    );
  });

  test("a select's options are its CHECK list, every value a literal", () => {
    assert.deepEqual(
      textOf(addColumn(table, { kind: "choice", name: "stage", values: ["new", "it's \\ won"] })),
      [
        `ALTER TABLE "sales"."deals"\n  ADD COLUMN "stage" text CHECK ("stage" = ANY (ARRAY[E'new', E'it\\'s \\\\ won']))`,
      ],
    );
  });

  test("a reference is a foreign key typed as the key it points at", () => {
    const reference: DdlColumn = {
      kind: "reference",
      name: "company_id",
      target: { column: "id", keyType: "int8", schema: "sales", table: "companies" },
    };
    assert.deepEqual(textOf(addColumn(table, reference)), [
      'ALTER TABLE "sales"."deals"\n  ADD COLUMN "company_id" bigint REFERENCES "sales"."companies" ("id") ON DELETE SET NULL',
    ]);
  });

  test("a new table has its id key and created_at, then its columns", () => {
    assert.deepEqual(
      textOf(
        createTableStatements({ schema: "public", table: "tickets" }, [
          { kind: "plain", name: "title", type: "text" },
          { kind: "choice", name: "priority", values: ["low"] },
        ]),
      ),
      [
        `CREATE TABLE "public"."tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "title" text,
  "priority" text CHECK ("priority" = ANY (ARRAY[E'low']))
)`,
      ],
    );
  });

  test("only key types an equality compares with can be referenced", () => {
    assert.ok(isKeySourceType("int4") && isKeySourceType("uuid") && isKeySourceType("varchar"));
    assert.equal(isKeySourceType("jsonb"), false);
    assert.equal(isKeySourceType("toString"), false);
  });
});

/** The customer database as a source with `accessMode`. */
const sourceWith = (accessMode: AccessMode) => {
  const { password, ...endpoint } = customerEndpoint();
  return createExternalSource(
    {
      ...endpoint,
      accessMode,
      ca: null,
      cacheKey: `test:${randomUUID()}`,
      maxConnections: 1,
      password: () => password,
      sslMode: "disable",
      statementTimeoutMs: 5000,
    },
    { allowPrivateHosts: true },
  );
};

describe("schema changes against a real database", { skip: dbSuiteSkip }, () => {
  const schema = `ddl_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  let customer: postgres.Sql;

  const tableNamed = async (name: string): Promise<IntrospectedTableDetail> => {
    const tables = await sourceWith("read_only").reader.introspect([schema]);
    const found = tables.find((table) => table.name === name);
    assert.ok(found, name);
    return found;
  };

  const columnNames = async (table: string) => {
    const { columns } = await tableNamed(table);
    return columns.map((column) => column.name);
  };

  const columnOf = async (table: string, name: string) => {
    const { columns } = await tableNamed(table);
    const found = columns.find((column) => column.name === name);
    assert.ok(found, `${table}.${name}`);
    return found;
  };

  const deals = { schema, table: "deals" };

  before(async () => {
    customer = customerAdmin();
    await customer.unsafe(`
      CREATE SCHEMA ${S};
      CREATE TABLE ${S}.companies (id int4 PRIMARY KEY, name text);
      CREATE TABLE ${S}.tags (code varchar(10) PRIMARY KEY);
      CREATE TABLE ${S}.deals (id int4 PRIMARY KEY, name text);
      INSERT INTO ${S}.companies VALUES (1, 'Acme');
      INSERT INTO ${S}.tags VALUES ('hot');
      INSERT INTO ${S}.deals VALUES (1, 'First');
    `);
  });

  after(async () => {
    await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
    await closeCustomerAdmin();
    await closeExternalPools();
  });

  test("a plain column is added nullable to a table with rows", async () => {
    const source = sourceWith("schema_write");
    await source.applySchema(addColumn(deals, { kind: "plain", name: "amount", type: "numeric" }));
    const amount = await columnOf("deals", "amount");
    assert.equal(amount.sourceType, "numeric");
    assert.equal(amount.isNullable, true);
    assert.equal(amount.hasDefault, false);
  });

  test("a CHECK list reads back as the select's values, even of one", async () => {
    const source = sourceWith("schema_write");
    await source.applySchema(
      addColumn(deals, { kind: "choice", name: "stage", values: ["new", "it's won"] }),
    );
    await source.applySchema(addColumn(deals, { kind: "choice", name: "tier", values: ["gold"] }));
    const stage = await columnOf("deals", "stage");
    assert.equal(stage.attributeType, "select");
    assert.deepEqual(stage.enumValues, ["new", "it's won"]);
    const tier = await columnOf("deals", "tier");
    assert.deepEqual(tier.enumValues, ["gold"]);
    await assert.rejects(customer.unsafe(`UPDATE ${S}.deals SET stage = 'lost'`), /check/u);
  });

  test("a reference is a foreign key the sync links, of the key's type", async () => {
    const source = sourceWith("schema_write");
    await source.applySchema(
      addColumn(deals, {
        kind: "reference",
        name: "company_id",
        target: { column: "id", keyType: "int4", schema, table: "companies" },
      }),
    );
    await source.applySchema(
      addColumn(deals, {
        kind: "reference",
        name: "tag",
        target: { column: "code", keyType: "varchar", schema, table: "tags" },
      }),
    );
    const company = await columnOf("deals", "company_id");
    assert.equal(company.sourceType, "int4");
    assert.deepEqual(company.references, { column: "id", schema, table: "companies" });
    assert.equal(company.attributeType, "record_reference");
    const tag = await columnOf("deals", "tag");
    assert.deepEqual(tag.references, {
      column: "code",
      schema,
      table: "tags",
    });
    await customer.unsafe(`UPDATE ${S}.deals SET company_id = 1, tag = 'hot'`);
    await customer.unsafe(`DELETE FROM ${S}.companies WHERE id = 1`);
    const [row] = await customer.unsafe(`SELECT company_id FROM ${S}.deals`);
    assert.equal(row?.company_id, null);
  });

  test("a new table gets its key and created_at, filled by the database", async () => {
    const source = sourceWith("schema_write");
    await source.applySchema(
      createTableStatements({ schema, table: "tickets" }, [
        { kind: "plain", name: "title", type: "text" },
        { kind: "plain", name: "done", type: "boolean" },
      ]),
    );
    const tickets = await tableNamed("tickets");
    assert.deepEqual(tickets.primaryKey, ["id"]);
    assert.deepEqual(
      tickets.columns.map((column) => [column.name, column.sourceType]),
      [
        ["id", "uuid"],
        ["created_at", "timestamptz"],
        ["title", "text"],
        ["done", "bool"],
      ],
    );
    const [row] = await customer.unsafe(
      `INSERT INTO ${S}.tickets (title) VALUES ('One') RETURNING id::text, created_at IS NOT NULL AS stamped`,
    );
    assert.match(String(row?.id), /^[0-9a-f-]{36}$/u);
    assert.equal(row?.stamped, true);
  });

  test("a source that doesn't allow schema changes runs none", async () => {
    for (const accessMode of ["read_only", "read_write"] as const) {
      await assert.rejects(
        sourceWith(accessMode).applySchema(
          addColumn(deals, { kind: "plain", name: "nope", type: "text" }),
        ),
        (error: Error) => error instanceof DataSourceError && error.code === "validation",
      );
    }
    const names = await columnNames("deals");
    assert.equal(names.includes("nope"), false);
  });

  test("statements run as one: a failure leaves nothing behind", async () => {
    await assert.rejects(
      sourceWith("schema_write").applySchema([
        ...addColumn(deals, { kind: "plain", name: "first", type: "text" }),
        ...addColumn(deals, { kind: "plain", name: "name", type: "text" }),
      ]),
      DataSourceError,
    );
    const names = await columnNames("deals");
    assert.equal(names.includes("first"), false);
  });

  test("a change that waits for a lock gives up after the lock timeout", async () => {
    const reader = await customer.reserve();
    try {
      await reader.unsafe("BEGIN");
      await reader.unsafe(`LOCK TABLE ${S}.deals IN ACCESS SHARE MODE`);
      const started = Date.now();
      await assert.rejects(
        sourceWith("schema_write").applySchema(
          addColumn(deals, { kind: "plain", name: "late", type: "text" }),
        ),
        (error: Error) => error instanceof DataSourceError && error.code === "timeout",
      );
      assert.ok(Date.now() - started < 15_000);
    } finally {
      await reader.unsafe("ROLLBACK");
      reader.release();
    }
  });
});
