import { runInOrder } from "@repo/contract/run-in-order";
import type { DdlColumnType } from "@repo/contract/schema/ddl-column-type";
import type {
  AlterColumnType,
  IndexMethod,
  ReferentialAction,
} from "@repo/contract/schema/schema-alter-schema";

import { validationError } from "./errors.ts";
import { DDL_STATEMENT_TIMEOUT_MS } from "./limits.ts";
import type { Operations } from "./operation.ts";
import type { SqlQuery } from "./sql.ts";
import { qualifiedName, quoteIdent, quoteLiteral } from "./sql.ts";

export interface DdlTable {
  schema: string;
  table: string;
}

const KEY_COLUMN_TYPES = {
  bpchar: "text",
  int2: "smallint",
  int4: "integer",
  int8: "bigint",
  numeric: "numeric",
  text: "text",
  uuid: "uuid",
  varchar: "text",
} as const;

type KeySourceType = keyof typeof KEY_COLUMN_TYPES;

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

const statement = (text: string) => ({ params: [], text });

/** They come together, or not at all. */
export const addColumnsStatements = (
  table: DdlTable,
  columns: readonly [DdlColumn, ...DdlColumn[]],
) => [
  statement(
    `ALTER TABLE ${qualifiedName(table.schema, table.table)}\n  ${columns.map((column) => `ADD COLUMN ${columnDefinition(column)}`).join(",\n  ")}`,
  ),
];

export const createTableStatements = (table: DdlTable, columns: readonly DdlColumn[]) => {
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
    async (tx) => {
      await runInOrder(statements, async (query) => {
        await tx.execute(query);
      });
    },
    { accessMode: "schema_write", statementTimeoutMs: DDL_STATEMENT_TIMEOUT_MS },
  );
};

const ACTION_SQL = {
  cascade: "CASCADE",
  no_action: "NO ACTION",
  restrict: "RESTRICT",
  set_default: "SET DEFAULT",
  set_null: "SET NULL",
} as const satisfies Record<ReferentialAction, string>;

const INDEX_METHOD_SQL = {
  brin: "brin",
  btree: "btree",
  gin: "gin",
  gist: "gist",
  hash: "hash",
  spgist: "spgist",
} as const satisfies Record<IndexMethod, string>;

const COLUMN_TYPE_SQL = {
  bigint: "bigint",
  boolean: "boolean",
  bytea: "bytea",
  date: "date",
  "double precision": "double precision",
  inet: "inet",
  integer: "integer",
  interval: "interval",
  json: "json",
  jsonb: "jsonb",
  numeric: "numeric",
  real: "real",
  smallint: "smallint",
  text: "text",
  time: "time",
  timestamp: "timestamp",
  timestamptz: "timestamptz",
  uuid: "uuid",
  varchar: "varchar",
} as const satisfies Record<AlterColumnType, string>;

interface EnumType {
  name: string;
  schema: string;
}

/** Every name resolved against the table as it stands, every expression checked. */
export type DdlAlter =
  | { column: string; kind: "dropColumn" }
  | { column: string; kind: "renameColumn"; to: string }
  | { array: boolean; column: string; kind: "setColumnType"; type: AlterColumnType }
  | { column: string; kind: "setNullable"; nullable: boolean }
  | { column: string; default: string | null; kind: "setDefault" }
  | { cascade: boolean; kind: "dropTable" }
  | { kind: "renameTable"; to: string }
  | {
      columns: readonly string[];
      kind: "createIndex";
      method: IndexMethod;
      name: string;
      unique: boolean;
      where: string | null;
    }
  | { kind: "dropIndex"; name: string }
  | {
      columns: readonly string[];
      kind: "addForeignKey";
      name: string;
      onDelete: ReferentialAction;
      onUpdate: ReferentialAction;
      target: DdlTable & { columns: readonly string[] };
    }
  | { columns: readonly string[]; kind: "addUnique"; name: string }
  | { expression: string; kind: "addCheck"; name: string }
  | { kind: "dropConstraint"; name: string }
  | { after: string | null; kind: "addEnumValue"; type: EnumType; value: string }
  | { from: string; kind: "renameEnumValue"; to: string; type: EnumType }
  | { enabled: boolean; kind: "setTrigger"; name: string }
  | { enabled: boolean; kind: "setRowLevelSecurity" };

type TableAlter = Exclude<
  DdlAlter,
  { kind: "addEnumValue" | "createIndex" | "dropIndex" | "dropTable" | "renameEnumValue" }
>;

const identList = (names: readonly string[]) => names.map(quoteIdent).join(", ");

const alterColumn = (column: string, change: string) =>
  `ALTER COLUMN ${quoteIdent(column)} ${change}`;

const columnTypeChange = (alter: Extract<DdlAlter, { kind: "setColumnType" }>) => {
  const type = `${COLUMN_TYPE_SQL[alter.type]}${alter.array ? "[]" : ""}`;

  return alterColumn(alter.column, `TYPE ${type} USING ${quoteIdent(alter.column)}::${type}`);
};

const constraintClause = (
  alter: Extract<TableAlter, { kind: "addCheck" | "addForeignKey" | "addUnique" }>,
) => {
  const name = `ADD CONSTRAINT ${quoteIdent(alter.name)}`;

  switch (alter.kind) {
    case "addForeignKey": {
      const { target } = alter;

      return `${name} FOREIGN KEY (${identList(alter.columns)}) REFERENCES ${qualifiedName(target.schema, target.table)} (${identList(target.columns)}) ON UPDATE ${ACTION_SQL[alter.onUpdate]} ON DELETE ${ACTION_SQL[alter.onDelete]}`;
    }

    case "addUnique": {
      return `${name} UNIQUE (${identList(alter.columns)})`;
    }

    case "addCheck": {
      return `${name} CHECK (${alter.expression})`;
    }

    default: {
      const exhaustive: never = alter;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const tableClause = (alter: TableAlter) => {
  switch (alter.kind) {
    case "dropColumn": {
      return `DROP COLUMN ${quoteIdent(alter.column)}`;
    }

    case "renameColumn": {
      return `RENAME COLUMN ${quoteIdent(alter.column)} TO ${quoteIdent(alter.to)}`;
    }

    case "setColumnType": {
      return columnTypeChange(alter);
    }

    case "setNullable": {
      return alterColumn(alter.column, alter.nullable ? "DROP NOT NULL" : "SET NOT NULL");
    }

    case "setDefault": {
      return alterColumn(
        alter.column,
        alter.default === null ? "DROP DEFAULT" : `SET DEFAULT ${alter.default}`,
      );
    }

    case "renameTable": {
      return `RENAME TO ${quoteIdent(alter.to)}`;
    }

    case "addForeignKey":
    case "addUnique":
    case "addCheck": {
      return constraintClause(alter);
    }

    case "dropConstraint": {
      return `DROP CONSTRAINT ${quoteIdent(alter.name)}`;
    }

    case "setTrigger": {
      return `${alter.enabled ? "ENABLE" : "DISABLE"} TRIGGER ${quoteIdent(alter.name)}`;
    }

    case "setRowLevelSecurity": {
      return `${alter.enabled ? "ENABLE" : "DISABLE"} ROW LEVEL SECURITY`;
    }

    default: {
      const exhaustive: never = alter;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const enumName = (type: EnumType) => qualifiedName(type.schema, type.name);

const alterText = (table: DdlTable, alter: DdlAlter) => {
  const name = qualifiedName(table.schema, table.table);

  switch (alter.kind) {
    case "dropTable": {
      return `DROP TABLE ${name}${alter.cascade ? " CASCADE" : ""}`;
    }

    case "createIndex": {
      const where = alter.where === null ? "" : ` WHERE ${alter.where}`;

      return `CREATE ${alter.unique ? "UNIQUE " : ""}INDEX ${quoteIdent(alter.name)} ON ${name} USING ${INDEX_METHOD_SQL[alter.method]} (${identList(alter.columns)})${where}`;
    }

    case "dropIndex": {
      return `DROP INDEX ${qualifiedName(table.schema, alter.name)}`;
    }

    case "addEnumValue": {
      const after = alter.after === null ? "" : ` AFTER ${quoteLiteral(alter.after)}`;

      return `ALTER TYPE ${enumName(alter.type)} ADD VALUE ${quoteLiteral(alter.value)}${after}`;
    }

    case "renameEnumValue": {
      return `ALTER TYPE ${enumName(alter.type)} RENAME VALUE ${quoteLiteral(alter.from)} TO ${quoteLiteral(alter.to)}`;
    }

    default: {
      return `ALTER TABLE ${name} ${tableClause(alter)}`;
    }
  }
};

/** One statement per op, in order: the caller runs them in one transaction. */
export const alterStatements = (table: DdlTable, alters: readonly DdlAlter[]) =>
  alters.map((alter) => statement(alterText(table, alter)));
