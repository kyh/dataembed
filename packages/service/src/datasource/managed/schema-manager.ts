/**
 * DDL for managed data sources: each workspace owns a schema `ws_<…>` in our database, with one
 * real table per object and one column per column-stored attribute. Names and types are
 * validated against strict patterns and an allowlist before they reach SQL; every change runs in
 * a transaction holding a per-schema advisory lock (so concurrent edits in one workspace
 * serialize) under a lock timeout (so DDL never queues behind long reads indefinitely).
 */
import { createHash } from "node:crypto";

import type { ManagedDdlType } from "@repo/contract/crm/field-type-schema";
import { MANAGED_DDL_TYPES } from "@repo/contract/crm/field-type-schema";

import { validationError } from "../errors";
import { advisoryKeyOf } from "../postgres/binding";
import { managedTarget } from "../postgres/pool-cache";
import type { SqlQuery } from "../postgres/sql";
import { qualifiedName, quoteIdent } from "../postgres/sql";
import type { TransactionScope } from "../postgres/transaction";
import { runTransaction } from "../postgres/transaction";

const SCHEMA_NAME = /^ws_[a-z0-9_]{1,40}$/u;
const TABLE_OR_COLUMN_NAME = /^[a-z][a-z0-9_]{0,62}$/u;
const DDL_TIMEOUT_MS = 30_000;
const SCHEMA_SLUG_LENGTH = 27;
const SCHEMA_HASH_LENGTH = 12;
const TOUCH_FUNCTION = "touch_updated_at";

/**
 * The canonical `sourceType` / `isArray` to record on an attribute created with each managed DDL
 * type (what the type map's `bindColumn` reads back).
 */
export const MANAGED_COLUMN_TYPES: Readonly<
  Record<ManagedDdlType, { isArray: boolean; sourceType: string }>
> = {
  boolean: { isArray: false, sourceType: "bool" },
  date: { isArray: false, sourceType: "date" },
  jsonb: { isArray: false, sourceType: "jsonb" },
  numeric: { isArray: false, sourceType: "numeric" },
  smallint: { isArray: false, sourceType: "int2" },
  text: { isArray: false, sourceType: "text" },
  "text[]": { isArray: true, sourceType: "text" },
  timestamptz: { isArray: false, sourceType: "timestamptz" },
  uuid: { isArray: false, sourceType: "uuid" },
};

/** Whether a DDL call created its table or column, or found it already there (and left it). */
interface DdlOutcome {
  created: boolean;
}

/** DDL for the workspace's managed schema in our own database. */
export interface ManagedSchemaManager {
  /** Adds a column unless the table already has one by that name (`created: false`). */
  addColumn: (options: {
    column: string;
    ddlType: ManagedDdlType;
    references: { schema: string; table: string; column: string } | null;
    schema: string;
    table: string;
  }) => Promise<DdlOutcome>;
  /** Creates a table (id, timestamps) unless one by that name exists (`created: false`). */
  createTable: (options: { schema: string; table: string }) => Promise<DdlOutcome>;
  dropColumn: (options: { column: string; schema: string; table: string }) => Promise<void>;
  /**
   * Drops a table and the managed columns referencing it (on other tables of the schema), all in
   * one transaction: on failure nothing has changed.
   */
  dropObject: (options: {
    referenceColumns: readonly { column: string; table: string }[];
    schema: string;
    table: string;
  }) => Promise<void>;
  /** Drops a whole managed schema with everything in it (the workspace is being deleted). */
  dropSchema: (schema: string) => Promise<void>;
  dropTable: (options: { schema: string; table: string }) => Promise<void>;
  ensureSchema: (schema: string) => Promise<void>;
}

/** A managed table's key, with the label of its attribute. */
export const MANAGED_KEY_COLUMN = { column: "id", label: "Record ID" } as const;
/** A managed table's timestamps, with the labels of their attributes. */
export const MANAGED_TIMESTAMP_COLUMNS = [
  { column: "created_at", label: "Created" },
  { column: "updated_at", label: "Updated" },
] as const;
/** Columns every managed table has; attributes may not add or drop them. */
export const MANAGED_SYSTEM_COLUMNS = [MANAGED_KEY_COLUMN, ...MANAGED_TIMESTAMP_COLUMNS] as const;

/** Runtime re-check of the closed union: callers' types are not a security boundary. */
const isManagedDdlType = (ddlType: string): ddlType is ManagedDdlType =>
  MANAGED_DDL_TYPES.some((allowed) => allowed === ddlType);

const isSystemColumn = (column: string) =>
  MANAGED_SYSTEM_COLUMNS.some((system) => system.column === column);

/**
 * The managed schema name for a workspace: `ws_` + the organization id's lowercase alphanumerics
 * (shortened) + a hash of the exact id. Deterministic, and distinct ids never collide even when
 * they differ only by case or punctuation.
 */
export const managedSchemaName = (organizationId: string) => {
  const slug = organizationId
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/gu, "")
    .slice(0, SCHEMA_SLUG_LENGTH);
  const hash = createHash("sha256")
    .update(organizationId)
    .digest("hex")
    .slice(0, SCHEMA_HASH_LENGTH);
  return slug ? `ws_${slug}_${hash}` : `ws_${hash}`;
};

const assertSchema = (schema: string) => {
  if (!SCHEMA_NAME.test(schema)) {
    throw validationError(`"${schema}" is not a managed schema name.`);
  }
  return schema;
};

const assertName = (name: string, label: string) => {
  if (!TABLE_OR_COLUMN_NAME.test(name)) {
    throw validationError(
      `${label} "${name}" must start with a letter and use only lowercase letters, digits and _ (max 63).`,
    );
  }
  return name;
};

/** Postgres' own system columns, on every table: no managed column can be named like one. */
export const POSTGRES_SYSTEM_COLUMNS: ReadonlySet<string> = new Set([
  "tableoid",
  "xmin",
  "cmin",
  "xmax",
  "cmax",
  "ctid",
]);

const assertAttributeColumn = (column: string) => {
  assertName(column, "Column");
  if (isSystemColumn(column)) {
    throw validationError(`"${column}" is a built-in column.`, column);
  }
  if (POSTGRES_SYSTEM_COLUMNS.has(column)) {
    throw validationError(`"${column}" is reserved by Postgres.`, column);
  }
  return column;
};

const statement = (text: string, params: SqlQuery["params"] = []): SqlQuery => ({ params, text });

/** Schema + the trigger function keeping `updated_at` current. Idempotent. */
const schemaStatements = (schema: string) => [
  statement(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)}`),
  statement(`CREATE OR REPLACE FUNCTION ${qualifiedName(schema, TOUCH_FUNCTION)}() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$`),
];

const runAll = async (scope: TransactionScope, statements: readonly SqlQuery[]) => {
  for (const query of statements) {
    await scope.execute(query);
  }
};

const dropColumnStatement = (schema: string, table: string, column: string) =>
  statement(
    `ALTER TABLE ${qualifiedName(schema, table)} DROP COLUMN IF EXISTS ${quoteIdent(column)}`,
  );

/**
 * Runs DDL of `schema` in a transaction on our database, holding the schema's advisory key (its
 * quoted name's, `advisoryKeyOf`) exclusively from the first statement.
 */
const ddl = <T>(schema: string, work: (scope: TransactionScope) => Promise<T>) =>
  runTransaction(
    managedTarget(),
    { accessMode: "read_write", statementTimeoutMs: DDL_TIMEOUT_MS },
    { objectKey: { key: advisoryKeyOf(quoteIdent(schema)), mode: "exclusive" } },
    work,
  );

/** The managed-source DDL runner (on our database, through the managed pool). */
export const managedSchemaManager = {
  addColumn: async ({ column, ddlType, references, schema, table }) => {
    assertSchema(schema);
    assertName(table, "Table");
    assertAttributeColumn(column);
    if (!isManagedDdlType(ddlType)) {
      throw validationError(`Unsupported column type "${ddlType}".`, column);
    }
    let foreignKey = "";
    if (references) {
      assertSchema(references.schema);
      assertName(references.table, "Table");
      assertName(references.column, "Column");
      foreignKey = ` REFERENCES ${qualifiedName(references.schema, references.table)} (${quoteIdent(references.column)}) ON DELETE SET NULL`;
    }
    const target = qualifiedName(schema, table);
    return await ddl(schema, async (scope) => {
      // Checked under the schema lock: a column another request just added is left alone, so
      // that request's rollback can't be confused with ours.
      const [existing] = await scope.query(
        statement(
          `SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_attribute WHERE attrelid = to_regclass($1) AND attname = $2 AND NOT attisdropped)::text AS "found"`,
          [target, column],
        ),
      );
      if (existing?.found === "true") {
        return { created: false };
      }
      await scope.execute(
        statement(`ALTER TABLE ${target} ADD COLUMN ${quoteIdent(column)} ${ddlType}${foreignKey}`),
      );
      return { created: true };
    });
  },
  createTable: async ({ schema, table }) => {
    assertSchema(schema);
    assertName(table, "Table");
    const target = qualifiedName(schema, table);
    return await ddl(schema, async (scope) => {
      await runAll(scope, schemaStatements(schema));
      const [existing] = await scope.query(
        statement(`SELECT to_regclass($1)::text AS "oid"`, [target]),
      );
      if (existing?.oid) {
        return { created: false };
      }
      await runAll(scope, [
        statement(`CREATE TABLE ${target} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
)`),
        statement(
          `CREATE TRIGGER ${quoteIdent(TOUCH_FUNCTION)} BEFORE UPDATE ON ${target} FOR EACH ROW EXECUTE FUNCTION ${qualifiedName(schema, TOUCH_FUNCTION)}()`,
        ),
      ]);
      return { created: true };
    });
  },
  dropColumn: async ({ column, schema, table }) => {
    assertSchema(schema);
    assertName(table, "Table");
    assertAttributeColumn(column);
    await ddl(schema, (scope) => scope.execute(dropColumnStatement(schema, table, column)));
  },
  // CASCADE drops foreign keys still pointing at the table (from columns not listed).
  dropObject: async ({ referenceColumns, schema, table }) => {
    assertSchema(schema);
    assertName(table, "Table");
    const columnDrops = referenceColumns.map((reference) =>
      dropColumnStatement(
        schema,
        assertName(reference.table, "Table"),
        assertAttributeColumn(reference.column),
      ),
    );
    await ddl(schema, (scope) =>
      runAll(scope, [
        ...columnDrops,
        statement(`DROP TABLE IF EXISTS ${qualifiedName(schema, table)} CASCADE`),
      ]),
    );
  },
  dropSchema: async (schema) => {
    assertSchema(schema);
    await ddl(schema, (scope) =>
      scope.execute(statement(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`)),
    );
  },
  // CASCADE drops foreign-key constraints pointing at the table (the referencing columns and
  // their values stay); the caller removes the matching reference attributes.
  dropTable: async ({ schema, table }) => {
    assertSchema(schema);
    assertName(table, "Table");
    await ddl(schema, (scope) =>
      scope.execute(statement(`DROP TABLE IF EXISTS ${qualifiedName(schema, table)} CASCADE`)),
    );
  },
  ensureSchema: async (schema) => {
    assertSchema(schema);
    await ddl(schema, (scope) => runAll(scope, schemaStatements(schema)));
  },
} satisfies ManagedSchemaManager;
