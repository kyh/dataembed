/**
 * Catalog introspection (pg_catalog, not information_schema: faster, and it exposes reltuples,
 * identity/generated columns and type categories). Produces one `IntrospectedTableDetail` per
 * table, view, materialized view, foreign table or partitioned table the role can see, with
 * columns resolved through domains to their base types, keys, foreign keys, enum labels and
 * `CHECK (col IN (…))` lists. Capped at `MAX_RELATIONS` relations and `MAX_COLUMNS` columns
 * each. Requires PostgreSQL 12+.
 *
 * Every query returns its rows as one JSON text value, parsed with zod: the shape is checked at
 * the boundary and no driver type parser is involved.
 */
import type { AttributeType } from "@repo/contract/crm/attribute-schema";
import type { IntrospectedTable } from "@repo/contract/data-source/data-source-schema";
import { z } from "zod";

import type { IntrospectedColumnDetail, IntrospectedTableDetail } from "../adapter";
import { queryError, validationError } from "../errors";
import type { TransactionScope } from "./transaction";
import type { SqlQuery } from "./sql";
import { arrayLiteral } from "./sql";
import { enumPgType, isWritableType, mapAttributeType, pgTypeInfo } from "./type-map";

export const MAX_RELATIONS = 2000;
export const MAX_COLUMNS = 500;
const MAX_SCHEMAS = 20;
const MAX_DOMAIN_DEPTH = 10;
const SYSTEM_SCHEMAS: ReadonlySet<string> = new Set([
  "information_schema",
  "pg_catalog",
  "pg_toast",
]);

/** `pg_relation_is_updatable` bits: 1 << CMD_UPDATE, CMD_INSERT, CMD_DELETE. */
const UPDATABLE_UPDATE = 4;
const UPDATABLE_INSERT = 8;
const UPDATABLE_DELETE = 16;

const RELATION_KINDS = {
  f: "foreign_table",
  m: "materialized_view",
  p: "partitioned_table",
  r: "table",
  v: "view",
} as const satisfies Record<string, IntrospectedTable["kind"]>;

const relationSchema = z.object({
  can_delete: z.boolean(),
  can_insert: z.boolean(),
  can_select: z.boolean(),
  can_update: z.boolean(),
  comment: z.string().nullable(),
  name: z.string(),
  oid: z.number(),
  relkind: z.enum(["f", "m", "p", "r", "v"]),
  schema: z.string(),
  updatable: z.number(),
});

const columnSchema = z.object({
  can_update: z.boolean(),
  comment: z.string().nullable(),
  default_expression: z.string().nullable(),
  generated: z.string(),
  identity: z.string(),
  name: z.string(),
  not_null: z.boolean(),
  position: z.number(),
  relid: z.number(),
  type_oid: z.number(),
  updatable: z.boolean(),
});

const typeSchema = z.object({
  base_oid: z.number(),
  category: z.string(),
  element_oid: z.number(),
  name: z.string(),
  oid: z.number(),
  schema: z.string(),
  typtype: z.string(),
});

const enumSchema = z.object({ labels: z.array(z.string()), type_oid: z.number() });

const keySchema = z.object({
  all_not_null: z.boolean(),
  columns: z.array(z.string()),
  index_name: z.string(),
  is_primary: z.boolean(),
  relid: z.number(),
});

const foreignKeySchema = z.object({
  columns: z.array(z.string()),
  relid: z.number(),
  target_columns: z.array(z.string()),
  target_schema: z.string(),
  target_table: z.string(),
});

const checkSchema = z.object({
  column_name: z.string(),
  definition: z.string(),
  relid: z.number(),
});

const rowEstimateSchema = z.object({ relid: z.number(), rows: z.number() });

type TypeRow = z.infer<typeof typeSchema>;

const jsonRows = (inner: string) =>
  `SELECT coalesce(json_agg(r), '[]')::text AS "rows" FROM (${inner}) AS r`;

const oidList = (oids: readonly number[]) => arrayLiteral(oids.map(String));

const fetchRows = async <T>(scope: TransactionScope, query: SqlQuery, schema: z.ZodType<T>) => {
  const [row] = await scope.query(query);
  const text = row?.rows;
  if (text === undefined || text === null) {
    throw queryError("Introspection returned no result.");
  }
  const parsed = z.array(schema).safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw queryError("Introspection returned an unexpected shape.", parsed.error);
  }
  return parsed.data;
};

const relationsQuery = (schemas: readonly string[]): SqlQuery => ({
  params: [arrayLiteral(schemas), String(MAX_RELATIONS)],
  text: jsonRows(`
    SELECT c.oid::int8 AS oid, n.nspname::text AS schema, c.relname::text AS name,
      c.relkind::text AS relkind, obj_description(c.oid, 'pg_class') AS comment,
      has_table_privilege(c.oid, 'SELECT') AS can_select,
      has_table_privilege(c.oid, 'INSERT') AS can_insert,
      has_table_privilege(c.oid, 'UPDATE') AS can_update,
      has_table_privilege(c.oid, 'DELETE') AS can_delete,
      pg_relation_is_updatable(c.oid, false) AS updatable
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition
      AND n.nspname = ANY($1::text::text[]) AND has_schema_privilege(n.oid, 'USAGE')
    ORDER BY n.nspname, c.relname
    LIMIT $2::text::int8`),
});

const columnsQuery = (relids: readonly number[]): SqlQuery => ({
  params: [oidList(relids), String(MAX_COLUMNS)],
  text: jsonRows(`
    SELECT * FROM (
      SELECT a.attrelid::int8 AS relid, a.attnum::int AS position, a.attname::text AS name,
        a.atttypid::int8 AS type_oid, a.attnotnull AS not_null,
        pg_get_expr(d.adbin, d.adrelid) AS default_expression,
        a.attidentity::text AS identity, a.attgenerated::text AS generated,
        col_description(a.attrelid, a.attnum) AS comment,
        has_column_privilege(a.attrelid, a.attnum, 'UPDATE') AS can_update,
        pg_column_is_updatable(a.attrelid, a.attnum, false) AS updatable,
        row_number() OVER (PARTITION BY a.attrelid ORDER BY a.attnum) AS ordinal
      FROM pg_catalog.pg_attribute a
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = ANY($1::text::oid[]) AND a.attnum > 0 AND NOT a.attisdropped
        AND has_column_privilege(a.attrelid, a.attnum, 'SELECT')
    ) AS columns
    WHERE ordinal <= $2::text::int8
    ORDER BY relid, position`),
});

const typesQuery = (oids: readonly number[]): SqlQuery => ({
  params: [oidList(oids)],
  text: jsonRows(`
    SELECT t.oid::int8 AS oid, t.typname::text AS name, n.nspname::text AS schema,
      t.typtype::text AS typtype, t.typcategory::text AS category,
      t.typbasetype::int8 AS base_oid, t.typelem::int8 AS element_oid
    FROM pg_catalog.pg_type t
    JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
    WHERE t.oid = ANY($1::text::oid[])`),
});

const enumsQuery = (oids: readonly number[]): SqlQuery => ({
  params: [oidList(oids)],
  text: jsonRows(`
    SELECT e.enumtypid::int8 AS type_oid,
      array_agg(e.enumlabel::text ORDER BY e.enumsortorder) AS labels
    FROM pg_catalog.pg_enum e
    WHERE e.enumtypid = ANY($1::text::oid[])
    GROUP BY e.enumtypid`),
});

const keysQuery = (relids: readonly number[]): SqlQuery => ({
  params: [oidList(relids)],
  text: jsonRows(`
    SELECT i.indrelid::int8 AS relid, i.indisprimary AS is_primary, ic.relname::text AS index_name,
      array(
        SELECT a.attname::text
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE k.ord <= i.indnkeyatts ORDER BY k.ord
      ) AS columns,
      coalesce((
        SELECT bool_and(a.attnotnull)
        FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
        WHERE k.ord <= i.indnkeyatts
      ), false) AS all_not_null
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
    WHERE i.indrelid = ANY($1::text::oid[]) AND i.indisunique AND i.indisvalid
      AND i.indpred IS NULL AND i.indexprs IS NULL`),
});

const foreignKeysQuery = (relids: readonly number[]): SqlQuery => ({
  params: [oidList(relids)],
  text: jsonRows(`
    SELECT con.conrelid::int8 AS relid, tn.nspname::text AS target_schema,
      tc.relname::text AS target_table,
      array(
        SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
        ORDER BY k.ord
      ) AS columns,
      array(
        SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum
        ORDER BY k.ord
      ) AS target_columns
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class tc ON tc.oid = con.confrelid
    JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
    WHERE con.contype = 'f' AND con.conrelid = ANY($1::text::oid[])
    ORDER BY con.conname`),
});

const checksQuery = (relids: readonly number[]): SqlQuery => ({
  params: [oidList(relids)],
  text: jsonRows(`
    SELECT con.conrelid::int8 AS relid, a.attname::text AS column_name,
      pg_get_constraintdef(con.oid) AS definition
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
    WHERE con.contype = 'c' AND cardinality(con.conkey) = 1
      AND con.conrelid = ANY($1::text::oid[])
    ORDER BY con.conname`),
});

/** Row estimates summed over partitions and inheritance children; -1 when never analyzed. */
const rowEstimatesQuery = (relids: readonly number[]): SqlQuery => ({
  params: [oidList(relids)],
  text: `WITH RECURSIVE tree AS (
    SELECT c.oid AS root, c.oid AS relid FROM pg_catalog.pg_class c
    WHERE c.oid = ANY($1::text::oid[])
    UNION ALL
    SELECT t.root, i.inhrelid FROM tree t JOIN pg_catalog.pg_inherits i ON i.inhparent = t.relid
  )
  ${jsonRows(`
    SELECT t.root::int8 AS relid,
      (CASE WHEN bool_or(c.reltuples >= 0) THEN sum(greatest(c.reltuples, 0)) ELSE -1 END)::float8 AS rows
    FROM tree t
    JOIN pg_catalog.pg_class c ON c.oid = t.relid
    WHERE c.relkind IN ('r', 'm', 'f')
    GROUP BY t.root`)}`,
});

// ─── types ──────────────────────────────────────────────────────────────────

/** Fetches type rows for `oids` plus every domain base and array element they lead to. */
const fetchTypeClosure = async (scope: TransactionScope, oids: readonly number[]) => {
  const types = new Map<number, TypeRow>();
  let pending = [...new Set(oids)];
  for (let round = 0; round < MAX_DOMAIN_DEPTH && pending.length > 0; round += 1) {
    const rows = await fetchRows(scope, typesQuery(pending), typeSchema);
    for (const row of rows) {
      types.set(row.oid, row);
    }
    pending = [
      ...new Set(
        rows
          .flatMap((row) => [
            row.typtype === "d" ? row.base_oid : 0,
            row.category === "A" ? row.element_oid : 0,
          ])
          .filter((oid) => oid !== 0 && !types.has(oid)),
      ),
    ];
  }
  return types;
};

/** Follows a domain chain to its base type. */
const baseTypeOf = (types: ReadonlyMap<number, TypeRow>, oid: number) => {
  let current = types.get(oid);
  for (let depth = 0; current?.typtype === "d" && depth < MAX_DOMAIN_DEPTH; depth += 1) {
    current = types.get(current.base_oid);
  }
  return current;
};

/** Canonical `pgType` of a (non-array, non-domain) type: see type-map.ts. */
const pgTypeNameOf = (type: TypeRow) => {
  if (type.typtype === "e") {
    return enumPgType(type.schema, type.name);
  }
  if (type.schema === "pg_catalog" || type.name === "citext") {
    return type.name;
  }
  return `${type.schema}.${type.name}`;
};

interface ResolvedType {
  /** Enum type oid, for its labels. */
  enumOid: number | null;
  isArray: boolean;
  pgType: string;
}

const resolveType = (types: ReadonlyMap<number, TypeRow>, oid: number): ResolvedType => {
  const base = baseTypeOf(types, oid);
  if (!base) {
    return { enumOid: null, isArray: false, pgType: `oid.${oid}` };
  }
  const isArray = base.category === "A" && base.element_oid !== 0;
  const element = isArray ? baseTypeOf(types, base.element_oid) : base;
  if (!element) {
    return { enumOid: null, isArray, pgType: `oid.${base.element_oid}` };
  }
  return {
    enumOid: element.typtype === "e" ? element.oid : null,
    isArray,
    pgType: pgTypeNameOf(element),
  };
};

// ─── CHECK (col IN (…)) ─────────────────────────────────────────────────────

const CHECK_LITERAL = /'(?<text>(?:[^']|'')*)'::[a-z][a-z0-9_ ."]*(?:\[\])?/gu;
const CHECK_SEPARATOR = /^[\s,]*$/u;

/** Index of the `]` closing an array opened just before `from`, skipping quoted literals. */
const closingBracketOf = (text: string, from: number) => {
  let quoted = false;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === "'") {
      quoted = !quoted;
    } else if (char === "]" && !quoted) {
      return index;
    }
  }
  return -1;
};

/**
 * Parses `CHECK ((col = ANY (ARRAY['a'::text, 'b'::text])))` (and the varchar variant with
 * casts) into its values. Returns null for any other check — combined conditions, non-literal
 * elements, or no `= ANY (ARRAY[…])` at all.
 */
export const parseCheckInValues = (definition: string) => {
  if (
    !definition.startsWith("CHECK (") ||
    / (?:AND|OR|IS) /u.test(definition) ||
    definition.split(" = ANY (").length !== 2
  ) {
    return null;
  }
  const start = definition.indexOf("ARRAY[");
  const end = closingBracketOf(definition, start + "ARRAY[".length);
  if (start === -1 || end === -1) {
    return null;
  }
  const inner = definition.slice(start + "ARRAY[".length, end);
  const values = [...inner.matchAll(CHECK_LITERAL)].map((match) =>
    (match.groups?.text ?? "").replaceAll("''", "'"),
  );
  const rest = inner.replaceAll(CHECK_LITERAL, "");
  return values.length > 0 && CHECK_SEPARATOR.test(rest) ? values : null;
};

// ─── assembly ───────────────────────────────────────────────────────────────

const hasBit = (mask: number, bit: number) => Math.floor(mask / bit) % 2 === 1;

type KeyRow = z.infer<typeof keySchema>;

/** The primary key, else the narrowest unique index over NOT NULL columns. */
const chooseKey = (keys: readonly KeyRow[]) => {
  const primary = keys.find((key) => key.is_primary);
  if (primary) {
    return primary.columns;
  }
  const [best] = keys
    .filter((key) => key.all_not_null && key.columns.length > 0)
    .toSorted(
      (a, b) => a.columns.length - b.columns.length || a.index_name.localeCompare(b.index_name),
    );
  return best ? best.columns : null;
};

const groupBy = <T>(rows: readonly T[], keyOf: (row: T) => number) => {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row)) ?? [];
    group.push(row);
    groups.set(keyOf(row), group);
  }
  return groups;
};

const validSchemas = (schemas: readonly string[]) => {
  const unique = [...new Set(schemas.map((schema) => schema.trim()))].filter(
    (schema) => schema.length > 0 && !SYSTEM_SCHEMAS.has(schema),
  );
  if (unique.length > MAX_SCHEMAS || unique.some((schema) => schema.length > 63)) {
    throw validationError(`Pick at most ${MAX_SCHEMAS} schemas with valid names.`);
  }
  return unique;
};

interface ColumnContext {
  checks: ReadonlyMap<string, string[]>;
  enumLabels: ReadonlyMap<number, string[]>;
  key: readonly string[];
  references: ReadonlyMap<
    string,
    { reference: IntrospectedColumnDetail["references"]; single: boolean }
  >;
  relationUpdatable: boolean;
  types: ReadonlyMap<number, TypeRow>;
}

const attributeTypeOf = (
  column: z.infer<typeof columnSchema>,
  resolved: ResolvedType,
  context: ColumnContext,
  checkValues: string[] | null,
): AttributeType => {
  const { kind } = pgTypeInfo(resolved.pgType);
  if (context.references.get(column.name)?.single) {
    return "record_reference";
  }
  if (checkValues && !resolved.isArray) {
    return "select";
  }
  return mapAttributeType({
    isArray: resolved.isArray,
    kind,
    name: column.name,
    udt: resolved.pgType,
  });
};

const columnDetail = (
  column: z.infer<typeof columnSchema>,
  context: ColumnContext,
): IntrospectedColumnDetail => {
  const resolved = resolveType(context.types, column.type_oid);
  const { cast, kind } = pgTypeInfo(resolved.pgType);
  const checkValues =
    kind === "text" && !resolved.isArray ? (context.checks.get(column.name) ?? null) : null;
  const isGenerated = column.generated !== "" || column.identity === "a";
  return {
    attributeType: attributeTypeOf(column, resolved, context, checkValues),
    cast,
    comment: column.comment,
    defaultExpression: column.default_expression,
    enumValues:
      resolved.enumOid === null ? checkValues : (context.enumLabels.get(resolved.enumOid) ?? null),
    isArray: resolved.isArray,
    isGenerated,
    isNullable: !column.not_null,
    isPrimaryKey: context.key.includes(column.name),
    isUpdatable:
      context.relationUpdatable &&
      column.can_update &&
      column.updatable &&
      !isGenerated &&
      isWritableType(resolved.pgType),
    kind,
    name: column.name,
    pgType: resolved.pgType,
    references: context.references.get(column.name)?.reference ?? null,
  };
};

const referencesOf = (foreignKeys: readonly z.infer<typeof foreignKeySchema>[]) => {
  const references = new Map<
    string,
    { reference: IntrospectedColumnDetail["references"]; single: boolean }
  >();
  for (const foreignKey of foreignKeys) {
    for (const [index, column] of foreignKey.columns.entries()) {
      if (!references.has(column)) {
        references.set(column, {
          reference: {
            column: foreignKey.target_columns[index] ?? "",
            schema: foreignKey.target_schema,
            table: foreignKey.target_table,
          },
          single: foreignKey.columns.length === 1,
        });
      }
    }
  }
  return references;
};

const checksOf = (checks: readonly z.infer<typeof checkSchema>[]) => {
  const values = new Map<string, string[]>();
  for (const check of checks) {
    const parsed = parseCheckInValues(check.definition);
    if (parsed && !values.has(check.column_name)) {
      values.set(check.column_name, parsed);
    }
  }
  return values;
};

/** Introspects the given schemas. */
export const introspectSchemas = async (
  scope: TransactionScope,
  schemas: readonly string[],
): Promise<IntrospectedTableDetail[]> => {
  const names = validSchemas(schemas);
  if (names.length === 0) {
    return [];
  }
  const relations = await fetchRows(scope, relationsQuery(names), relationSchema);
  const relids = relations.map((relation) => relation.oid);
  if (relids.length === 0) {
    return [];
  }
  const columns = await fetchRows(scope, columnsQuery(relids), columnSchema);
  const types = await fetchTypeClosure(
    scope,
    columns.map((column) => column.type_oid),
  );
  const enumOids = [...types.values()]
    .filter((type) => type.typtype === "e")
    .map((type) => type.oid);
  const enums =
    enumOids.length === 0 ? [] : await fetchRows(scope, enumsQuery(enumOids), enumSchema);
  const keys = groupBy(await fetchRows(scope, keysQuery(relids), keySchema), (row) => row.relid);
  const foreignKeys = groupBy(
    await fetchRows(scope, foreignKeysQuery(relids), foreignKeySchema),
    (row) => row.relid,
  );
  const checks = groupBy(
    await fetchRows(scope, checksQuery(relids), checkSchema),
    (row) => row.relid,
  );
  const estimateRows = await fetchRows(scope, rowEstimatesQuery(relids), rowEstimateSchema);
  const estimates = new Map(estimateRows.map((row) => [row.relid, row.rows]));
  const columnsByRelation = groupBy(columns, (row) => row.relid);
  const enumLabels = new Map(enums.map((row) => [row.type_oid, row.labels]));

  return relations.map((relation) => {
    const key = chooseKey(keys.get(relation.oid) ?? []);
    const context: ColumnContext = {
      checks: checksOf(checks.get(relation.oid) ?? []),
      enumLabels,
      key: key ?? [],
      references: referencesOf(foreignKeys.get(relation.oid) ?? []),
      relationUpdatable: hasBit(relation.updatable, UPDATABLE_UPDATE),
      types,
    };
    const estimate = estimates.get(relation.oid) ?? -1;
    return {
      approxRows: estimate < 0 ? null : Math.round(estimate),
      columns: (columnsByRelation.get(relation.oid) ?? []).map((column) =>
        columnDetail(column, context),
      ),
      comment: relation.comment,
      importedObjectId: null,
      kind: RELATION_KINDS[relation.relkind],
      name: relation.name,
      primaryKey: key,
      privileges: {
        delete: relation.can_delete && hasBit(relation.updatable, UPDATABLE_DELETE),
        insert: relation.can_insert && hasBit(relation.updatable, UPDATABLE_INSERT),
        select: relation.can_select,
        update: relation.can_update && hasBit(relation.updatable, UPDATABLE_UPDATE),
      },
      schema: relation.schema,
    };
  });
};
