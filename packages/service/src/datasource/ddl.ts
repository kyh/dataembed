// Nothing a caller writes reaches the SQL as SQL: names are quoted, values are literals, types come
// from closed lists. New columns are nullable without a default, so adding one never rewrites a
// table. The lock timeout stops a change queueing behind a long read and holding up every read after.
import type { DdlColumnType } from "@repo/contract/crm/field-type-schema";

import { validationError } from "./errors";
import type { Operations } from "./operation";
import type { SqlQuery } from "./sql";
import { qualifiedName, quoteIdent, quoteLiteral } from "./sql";

export interface DdlTable {
  schema: string;
  table: string;
}

/** Typed as one the key's equality compares with, so the foreign key holds. */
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

export type DdlColumn =
  | { kind: "plain"; name: string; type: DdlColumnType }
  | { kind: "choice"; name: string; values: readonly [string, ...string[]] }
  | {
      kind: "reference";
      name: string;
      target: DdlTable & { column: string; keyType: KeySourceType };
    };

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

/** They come together, or not at all. */
export const addColumnsStatements = (
  table: DdlTable,
  columns: readonly [DdlColumn, ...DdlColumn[]],
): SqlQuery[] => [
  statement(
    `ALTER TABLE ${qualifiedName(table.schema, table.table)}\n  ${columns.map((column) => `ADD COLUMN ${columnDefinition(column)}`).join(",\n  ")}`,
  ),
];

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

/** Callers check the source allows schema changes first; this keeps it so. */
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
