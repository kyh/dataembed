/**
 * The schema changes dataembed makes in a data source (`schema.change`): columns added to a
 * table, or a new table. Compiling is pure (`addColumnsStatements`, `createTableStatements`):
 * names are quoted, values are literals, and types come from closed lists (`DDL_COLUMN_TYPES`,
 * `KEY_COLUMN_TYPES`), so nothing a caller writes reaches the SQL as SQL.
 *
 * Every new column is nullable without a default, so adding one never rewrites a table or fails
 * on its rows. A select's options become its CHECK list, written as `= ANY (ARRAY[…])` (what
 * Postgres keeps an `IN` list as, even of one value), which the sync reads back as the options.
 * A reference is a foreign key to the target's single key column, typed as that key, `ON DELETE
 * SET NULL`. They run in one read-write transaction (`runSchemaStatements`) whose lock timeout
 * stops a change that would queue behind a long read and hold up every read after it.
 */
import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";

import { validationError } from "../errors";
import type { Operations } from "./operation";
import type { SqlQuery } from "./sql";
import { qualifiedName, quoteIdent, quoteLiteral } from "./sql";

/** A table of the data source. */
export interface DdlTable {
  schema: string;
  table: string;
}

/**
 * The key types a reference may point at (by the key's `sourceType`), and the type its column
 * is given: one the key's equality compares with, so the foreign key holds.
 */
export const KEY_COLUMN_TYPES = {
  bpchar: "text",
  int2: "smallint",
  int4: "integer",
  int8: "bigint",
  numeric: "numeric",
  text: "text",
  uuid: "uuid",
  varchar: "text",
} as const;
export type KeySourceType = keyof typeof KEY_COLUMN_TYPES;

export const isKeySourceType = (sourceType: string): sourceType is KeySourceType =>
  Object.hasOwn(KEY_COLUMN_TYPES, sourceType);

/** A column to make: of a plain type, a text column with a CHECK list, or a reference. */
export type DdlColumn =
  | { kind: "plain"; name: string; type: DdlColumnType }
  | { kind: "choice"; name: string; values: readonly [string, ...string[]] }
  | {
      kind: "reference";
      name: string;
      target: DdlTable & { column: string; keyType: KeySourceType };
    };

/** The longest a schema change may run; its lock wait is the source's (`MAX_LOCK_TIMEOUT_MS`). */
export const DDL_STATEMENT_TIMEOUT_MS = 30_000;

const columnDefinition = (column: DdlColumn) => {
  const name = quoteIdent(column.name);
  switch (column.kind) {
    case "plain": {
      return `${name} ${column.type}`;
    }
    case "choice": {
      return `${name} text CHECK (${name} = ANY (ARRAY[${column.values.map(quoteLiteral).join(", ")}]))`;
    }
    case "reference": {
      const { target } = column;
      return `${name} ${KEY_COLUMN_TYPES[target.keyType]} REFERENCES ${qualifiedName(target.schema, target.table)} (${quoteIdent(target.column)}) ON DELETE SET NULL`;
    }
    default: {
      const unknown: never = column;
      return unknown;
    }
  }
};

const statement = (text: string): SqlQuery => ({ params: [], text });

/** One `ALTER TABLE` adding every column: they come together, or not at all. */
export const addColumnsStatements = (
  table: DdlTable,
  columns: readonly [DdlColumn, ...DdlColumn[]],
): SqlQuery[] => [
  statement(
    `ALTER TABLE ${qualifiedName(table.schema, table.table)}\n  ${columns.map((column) => `ADD COLUMN ${columnDefinition(column)}`).join(",\n  ")}`,
  ),
];

/** A table with an `id uuid` key and `created_at`, then `columns`. */
export const createTableStatements = (
  table: DdlTable,
  columns: readonly DdlColumn[],
): SqlQuery[] => {
  const definitions = [
    `${quoteIdent("id")} uuid PRIMARY KEY DEFAULT gen_random_uuid()`,
    `${quoteIdent("created_at")} timestamptz NOT NULL DEFAULT now()`,
    ...columns.map(columnDefinition),
  ];
  return [
    statement(
      `CREATE TABLE ${qualifiedName(table.schema, table.table)} (\n  ${definitions.join(",\n  ")}\n)`,
    ),
  ];
};

/**
 * Runs `statements` in one read-write transaction of the source's (see the module comment).
 * Refused unless the source allows schema changes: callers check first, this keeps it so.
 */
export const runSchemaStatements = async (
  operations: Operations,
  statements: readonly SqlQuery[],
) => {
  if (operations.options.accessMode !== "schema_write") {
    throw validationError("This data source doesn't allow schema changes.");
  }
  await operations.run(
    {},
    async (scope) => {
      for (const query of statements) {
        await scope.execute(query);
      }
    },
    { accessMode: "schema_write", statementTimeoutMs: DDL_STATEMENT_TIMEOUT_MS },
  );
};
