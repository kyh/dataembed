import { pipeline } from "node:stream/promises";

import { z } from "zod";

import { toDataSourceError } from "./driver-error";
import { validationError } from "./errors";
import { jsonArray, parseRows } from "./introspect";
import type { DataSourceSql } from "./pool-cache";
import { arrayLiteral, qualifiedName, quoteIdent, quoteLiteral } from "./sql";
import type { Transaction } from "./transaction";

export interface CopyTable {
  schema: string;
  table: string;
}

/** How long each of a copy's statements may run, wherever it runs. */
export const COPY_STATEMENT_TIMEOUT_MS = 15 * 60 * 1000;

const IDENTITY_TYPES: ReadonlySet<string> = new Set(["smallint", "integer", "bigint"]);

const NEXTVAL = /^nextval\(/u;

const columnSchema = z.object({
  default_expr: z.string().nullable(),
  elem_kind: z.string().nullable(),
  elem_name: z.string().nullable(),
  elem_schema: z.string().nullable(),
  enum_values: z.array(z.string()).nullable(),
  formatted: z.string(),
  generated: z.string(),
  identity: z.string(),
  name: z.string(),
  not_null: z.boolean(),
  schema: z.string(),
  table: z.string(),
  type_kind: z.string(),
  type_name: z.string(),
  type_schema: z.string(),
});

const actionSchema = z.enum(["a", "c", "d", "n", "r"]);

const constraintSchema = z.object({
  columns: z.array(z.string()),
  deferrable: z.boolean(),
  deferred: z.boolean(),
  definition: z.string(),
  match: z.string(),
  name: z.string(),
  on_delete: actionSchema.nullable(),
  on_update: actionSchema.nullable(),
  ref_columns: z.array(z.string()),
  ref_schema: z.string().nullable(),
  ref_table: z.string().nullable(),
  schema: z.string(),
  table: z.string(),
  type: z.enum(["p", "u", "c", "f", "x"]),
});

const indexSchema = z.object({
  body: z.string(),
  name: z.string(),
  schema: z.string(),
  table: z.string(),
  unique: z.boolean(),
});

const definitionsSchema = z.object({
  columns: z.string(),
  constraints: z.string(),
  indexes: z.string(),
});

type SourceColumn = z.infer<typeof columnSchema>;

type SourceConstraintRow = z.infer<typeof constraintSchema>;

type SourceIndex = z.infer<typeof indexSchema>;

const IN_TABLES = `(n.nspname, c.relname) IN (SELECT * FROM unnest($1::text[], $2::text[]))`;

const COLUMNS_SQL = `
  SELECT n.nspname AS schema, c.relname AS table, a.attname AS name, a.attnotnull AS not_null,
    a.attidentity::text AS identity, a.attgenerated::text AS generated,
    pg_get_expr(d.adbin, d.adrelid) AS default_expr,
    format_type(a.atttypid, a.atttypmod) AS formatted,
    t.typtype::text AS type_kind, tn.nspname AS type_schema, t.typname AS type_name,
    et.typtype::text AS elem_kind, etn.nspname AS elem_schema, et.typname AS elem_name,
    CASE WHEN coalesce(et.typtype, t.typtype) = 'e' THEN array(
      SELECT l.enumlabel::text FROM pg_catalog.pg_enum l
      WHERE l.enumtypid = coalesce(et.oid, t.oid) ORDER BY l.enumsortorder
    ) END AS enum_values
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
  JOIN pg_catalog.pg_namespace tn ON tn.oid = t.typnamespace
  LEFT JOIN pg_catalog.pg_type et ON et.oid = t.typelem AND t.typcategory = 'A'
  LEFT JOIN pg_catalog.pg_namespace etn ON etn.oid = et.typnamespace
  LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
  WHERE ${IN_TABLES} AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY n.nspname, c.relname, a.attnum`;

const keyColumns = (keys: string, relation: string) => `array(
      SELECT a.attname::text FROM unnest(${keys}) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = ${relation} AND a.attnum = k.attnum
      ORDER BY k.ord
    )`;

const CONSTRAINTS_SQL = `
  SELECT n.nspname AS schema, c.relname AS table, con.conname AS name, con.contype::text AS type,
    pg_get_constraintdef(con.oid) AS definition,
    ${keyColumns("con.conkey", "con.conrelid")} AS columns,
    coalesce(${keyColumns("con.confkey", "con.confrelid")}, '{}') AS ref_columns,
    fn.nspname AS ref_schema, fc.relname AS ref_table,
    NULLIF(con.confupdtype, ' ')::text AS on_update, NULLIF(con.confdeltype, ' ')::text AS on_delete,
    con.confmatchtype::text AS match, con.condeferrable AS deferrable, con.condeferred AS deferred
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_catalog.pg_class fc ON fc.oid = con.confrelid
  LEFT JOIN pg_catalog.pg_namespace fn ON fn.oid = fc.relnamespace
  WHERE ${IN_TABLES} AND con.contype IN ('p', 'u', 'c', 'f', 'x') AND con.conislocal
  ORDER BY n.nspname, c.relname, con.contype <> 'p', con.conname`;

const INDEXES_SQL = `
  SELECT n.nspname AS schema, c.relname AS table, ic.relname AS name, i.indisunique AS unique,
    substring(pg_get_indexdef(i.indexrelid) from ' USING .*$') AS body
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE ${IN_TABLES} AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint con
    WHERE con.conindid = i.indexrelid AND con.conrelid = i.indrelid AND con.contype IN ('p', 'u', 'x')
  )
  ORDER BY n.nspname, c.relname, ic.relname`;

const tableParams = (tables: readonly CopyTable[]) => [
  arrayLiteral(tables.map((one) => one.schema)),
  arrayLiteral(tables.map((one) => one.table)),
];

const keyOf = (table: CopyTable) => JSON.stringify([table.schema, table.table]);

interface TableDefinition {
  columns: SourceColumn[];
  constraints: SourceConstraintRow[];
  indexes: SourceIndex[];
  source: CopyTable;
}

const grouped = <T extends CopyTable>(rows: readonly T[]) => {
  const groups = new Map<string, T[]>();

  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  return groups;
};

type ReadScope = Pick<Transaction, "query">;

const textRowSchema = z.record(z.string(), z.string().nullable());

const sideScope = (sql: DataSourceSql) =>
  ({
    query: async (query) =>
      z.array(textRowSchema).parse([...(await sql.unsafe(query.text, query.params))]),
  }) satisfies ReadScope;

const readTableDefinitions = async (tx: ReadScope, tables: readonly CopyTable[]) => {
  const params = tableParams(tables);

  const rows = await tx.query({
    params,
    text: `SELECT ${jsonArray(COLUMNS_SQL)} AS columns, ${jsonArray(CONSTRAINTS_SQL)} AS constraints, ${jsonArray(INDEXES_SQL)} AS indexes`,
  });

  const [row] = z.array(definitionsSchema).parse(rows);
  const columns = grouped(parseRows(row?.columns, columnSchema));
  const constraints = grouped(parseRows(row?.constraints, constraintSchema));
  const indexes = grouped(parseRows(row?.indexes, indexSchema));

  return tables.map((source) => {
    const key = keyOf(source);
    const own = columns.get(key) ?? [];

    if (own.length === 0) {
      throw validationError(
        `${source.schema}.${source.table} isn't there to copy, or has no columns.`,
      );
    }

    return {
      columns: own,
      constraints: constraints.get(key) ?? [],
      indexes: indexes.get(key) ?? [],
      source,
    } satisfies TableDefinition;
  });
};

const existingTables = async (tx: ReadScope, schema: string, names: readonly string[]) => {
  const rows = await tx.query({
    params: [schema, arrayLiteral(names)],
    text: "SELECT c.relname::text AS name FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = $1 AND c.relname = ANY($2::text[]) AND c.relkind IN ('r', 'p', 'v', 'm', 'f')",
  });

  return new Set(rows.map((one) => String(one.name)));
};

const existingTypes = async (tx: ReadScope, schema: string, names: readonly string[]) => {
  const rows = await tx.query({
    params: [schema, arrayLiteral(names)],
    text: "SELECT t.typname::text AS name FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = $1 AND t.typname = ANY($2::text[])",
  });

  return new Set(rows.map((one) => String(one.name)));
};

const ACTIONS = {
  a: "NO ACTION",
  c: "CASCADE",
  d: "SET DEFAULT",
  n: "SET NULL",
  r: "RESTRICT",
} as const satisfies Record<z.infer<typeof actionSchema>, string>;

const actionOf = (code: z.infer<typeof actionSchema> | null) =>
  code === null ? "NO ACTION" : ACTIONS[code];

interface EnumType {
  name: string;
  values: string[];
}

const isEnum = (column: SourceColumn) => (column.elem_kind ?? column.type_kind) === "e";

const isBuiltIn = (column: SourceColumn) =>
  (column.elem_schema ?? column.type_schema) === "pg_catalog";

const typeOf = (column: SourceColumn, schema: string) => {
  if (isEnum(column)) {
    const name = column.elem_name ?? column.type_name;

    return `${qualifiedName(schema, name)}${column.elem_kind === null ? "" : "[]"}`;
  }

  return column.formatted;
};

const isIdentity = (column: SourceColumn) =>
  column.identity !== "" ||
  (column.default_expr !== null &&
    NEXTVAL.test(column.default_expr) &&
    IDENTITY_TYPES.has(column.formatted));

const ENUM_DEFAULT = /^'(?<label>(?:[^']|'')*)'::/u;

const defaultOf = (column: SourceColumn, type: string) => {
  const expression = column.default_expr;

  if (expression === null || NEXTVAL.test(expression)) {
    return null;
  }

  if (!isEnum(column)) {
    return expression;
  }

  const label = ENUM_DEFAULT.exec(expression)?.groups?.label;

  return label === undefined ? null : `${quoteLiteral(label.replaceAll("''", "'"))}::${type}`;
};

const columnDefinition = (column: SourceColumn, schema: string) => {
  const type = typeOf(column, schema);
  const parts = [quoteIdent(column.name), type];
  const fallback = defaultOf(column, type);

  if (column.generated === "s" && column.default_expr !== null) {
    parts.push(`GENERATED ALWAYS AS (${column.default_expr}) STORED`);
  } else if (isIdentity(column)) {
    parts.push("GENERATED BY DEFAULT AS IDENTITY");
  } else if (fallback !== null) {
    parts.push(`DEFAULT ${fallback}`);
  }

  if (column.not_null) {
    parts.push("NOT NULL");
  }

  return parts.join(" ");
};

const unsupportedTypeOf = (definition: TableDefinition) => {
  const column = definition.columns.find((one) => !isBuiltIn(one) && !isEnum(one));

  return column
    ? `${definition.source.schema}.${definition.source.table}.${column.name} is a ${column.formatted}: a copy makes only Postgres's own types and enums.`
    : null;
};

interface CopyMapping {
  definition: TableDefinition;
  target: CopyTable;
}

const targetOf = (mappings: readonly CopyMapping[], schema: string | null, table: string | null) =>
  mappings.find(
    (one) => one.definition.source.schema === schema && one.definition.source.table === table,
  )?.target ?? null;

const foreignKey = (constraint: SourceConstraintRow, target: CopyTable) => {
  const match = constraint.match === "f" ? " MATCH FULL" : "";

  const deferrable = constraint.deferrable
    ? ` DEFERRABLE INITIALLY ${constraint.deferred ? "DEFERRED" : "IMMEDIATE"}`
    : "";

  return `FOREIGN KEY (${constraint.columns.map(quoteIdent).join(", ")}) REFERENCES ${qualifiedName(target.schema, target.table)} (${constraint.ref_columns.map(quoteIdent).join(", ")})${match} ON UPDATE ${actionOf(constraint.on_update)} ON DELETE ${actionOf(constraint.on_delete)}${deferrable}`;
};

interface CopyStatements {
  before: string[];
  after: string[];
  skippedForeignKeys: string[][];
}

const enumsOf = (mappings: readonly CopyMapping[]) => {
  const enums = new Map<string, EnumType>();

  for (const { definition } of mappings) {
    for (const column of definition.columns.filter(isEnum)) {
      const name = column.elem_name ?? column.type_name;
      enums.set(name, { name, values: column.enum_values ?? [] });
    }
  }

  return [...enums.values()];
};

const copyStatements = (
  mappings: readonly CopyMapping[],
  { dropFirst, enumsThere }: { dropFirst: ReadonlySet<string>; enumsThere: ReadonlySet<string> },
) => {
  const [first] = mappings;
  const schema = first?.target.schema ?? "public";
  const before: string[] = [];
  const after: string[] = [];
  const foreignKeys: string[] = [];

  for (const { name, values } of enumsOf(mappings)) {
    if (!enumsThere.has(name)) {
      before.push(
        `CREATE TYPE ${qualifiedName(schema, name)} AS ENUM (${values.map(quoteLiteral).join(", ")})`,
      );
    }
  }

  for (const { target } of mappings) {
    if (dropFirst.has(target.table)) {
      before.push(`DROP TABLE ${qualifiedName(target.schema, target.table)} CASCADE`);
    }
  }

  const skippedForeignKeys = mappings.map(({ definition, target }) => {
    const name = qualifiedName(target.schema, target.table);
    before.push(
      `CREATE TABLE ${name} (\n  ${definition.columns.map((column) => columnDefinition(column, target.schema)).join(",\n  ")}\n)`,
    );
    const skipped: string[] = [];

    for (const constraint of definition.constraints) {
      if (constraint.type !== "f") {
        after.push(
          `ALTER TABLE ${name} ADD CONSTRAINT ${quoteIdent(constraint.name)} ${constraint.definition}`,
        );
        continue;
      }

      const referenced = targetOf(mappings, constraint.ref_schema, constraint.ref_table);

      if (referenced === null) {
        skipped.push(constraint.name);
      } else {
        foreignKeys.push(
          `ALTER TABLE ${name} ADD CONSTRAINT ${quoteIdent(constraint.name)} ${foreignKey(constraint, referenced)}`,
        );
      }
    }

    for (const index of definition.indexes) {
      after.push(
        `CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${quoteIdent(index.name)} ON ${name}${index.body}`,
      );
    }

    for (const column of definition.columns.filter(isIdentity)) {
      after.push(
        `SELECT setval(pg_get_serial_sequence(${quoteLiteral(name)}, ${quoteLiteral(column.name)}), coalesce(max(${quoteIdent(column.name)}), 0) + 1, false) FROM ${name}`,
      );
    }

    return skipped;
  });

  return { after: [...after, ...foreignKeys], before, skippedForeignKeys } satisfies CopyStatements;
};

const copiedColumns = (definition: TableDefinition) =>
  definition.columns
    .filter((column) => column.generated !== "s")
    .map((column) => quoteIdent(column.name));

const LINE_FEED = 0x0a;

const counted = (onRows: (rows: number) => Promise<void>) =>
  async function* count(chunks: AsyncIterable<Buffer>) {
    let rows = 0;

    for await (const chunk of chunks) {
      rows += chunk.reduce((lines, byte) => lines + (byte === LINE_FEED ? 1 : 0), 0);
      await onRows(rows);
      yield chunk;
    }
  };

const copyCommandsOf = ({ definition, target }: CopyMapping) => {
  const columns = copiedColumns(definition).join(", ");
  const from = qualifiedName(definition.source.schema, definition.source.table);

  return {
    into: `COPY ${qualifiedName(target.schema, target.table)} (${columns}) FROM STDIN`,
    out: `COPY (SELECT ${columns} FROM ${from}) TO STDOUT`,
  };
};

type Reader = <T>(work: (tx: ReadScope) => Promise<T>) => Promise<T>;

/** A side connection's statements as a reader: in the snapshot `inSnapshot` holds open. */
export const sideReader = (sql: DataSourceSql) => {
  const reader: Reader = (work) => work(sideScope(sql));

  return reader;
};

/**
 * What copying `tables` into `targetSchema` makes, read from both sides: why it can't (a column of
 * a type a copy doesn't make), the tables the target has already, the rows' COPY commands, and its
 * statements, which drop those tables first when the copy replaces them.
 */
export const readCopyPlan = async (
  read: { source: Reader; target: Reader },
  tables: readonly CopyTable[],
  targetSchema: string,
) => {
  const definitions = await read.source((tx) => readTableDefinitions(tx, tables));

  const mappings = definitions.map(
    (definition) =>
      ({
        definition,
        target: { schema: targetSchema, table: definition.source.table },
      }) satisfies CopyMapping,
  );

  const enums = definitions.flatMap((definition) =>
    definition.columns.flatMap((column) => [column.elem_name ?? column.type_name]),
  );

  const { existing, enumsThere } = await read.target(async (tx) => ({
    enumsThere: await existingTypes(tx, targetSchema, enums),
    existing: await existingTables(
      tx,
      targetSchema,
      tables.map((one) => one.table),
    ),
  }));

  return {
    commands: mappings.map(copyCommandsOf),
    existing,
    statements: (replace: boolean) =>
      copyStatements(mappings, { dropFirst: replace ? existing : new Set(), enumsThere }),
    unsupported: definitions.map(unsupportedTypeOf).find((problem) => problem !== null) ?? null,
  };
};

type CopyPlan = Awaited<ReturnType<typeof readCopyPlan>>;

/** `source` holds the snapshot transaction the definitions were read in; the target's is its own. */
export const runCopy = async (
  source: DataSourceSql,
  target: DataSourceSql,
  run: {
    plan: CopyPlan;
    statements: CopyStatements;
    onRows: (table: number, rows: number) => Promise<void>;
  },
) => {
  try {
    await target.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL statement_timeout = ${COPY_STATEMENT_TIMEOUT_MS}`);

      for (const statement of run.statements.before) {
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        await tx.unsafe(statement);
      }

      for (const [index, { into, out }] of run.plan.commands.entries()) {
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        const reading = await source.unsafe(out).readable();
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        const writing = await tx.unsafe(into).writable();
        // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
        await run.onRows(index, 0);
        // oxlint-disable-next-line no-await-in-loop -- each poll or retry waits on the one before
        await pipeline(
          reading,
          counted((rows) => run.onRows(index, rows)),
          writing,
        );
      }

      for (const statement of run.statements.after) {
        // oxlint-disable-next-line no-await-in-loop -- statements run in order on one transaction's connection
        await tx.unsafe(statement);
      }
    });
  } catch (error) {
    throw toDataSourceError(error);
  }
};

/** Opens the snapshot both the plan and the rows read from. */
export const inSnapshot = async <T>(source: DataSourceSql, work: () => Promise<T>) => {
  await source.unsafe(
    `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout = ${COPY_STATEMENT_TIMEOUT_MS}`,
  );

  try {
    return await work();
  } catch (error) {
    throw toDataSourceError(error);
  } finally {
    await source.unsafe("ROLLBACK").catch(() => null);
  }
};
