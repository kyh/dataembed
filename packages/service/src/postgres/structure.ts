import type {
  ForeignKeyAction,
  TablePolicy,
  TableTrigger,
} from "@repo/contract/object/structure-schema";
import { z } from "zod";

import { queryError } from "./errors";
import { jsonArray, parseRows } from "./introspect";
import type { SourceConstraint, SourceTableStructure } from "./source";
import type { SqlQuery } from "./sql";
import type { TransactionScope } from "./transaction";

const MAX_ITEMS = 500;

const RELATION_KINDS = {
  f: "foreign_table",
  m: "materialized_view",
  p: "partitioned_table",
  r: "table",
  v: "view",
} as const satisfies Record<string, SourceTableStructure["kind"]>;

const FOREIGN_KEY_ACTIONS = {
  a: "no_action",
  c: "cascade",
  d: "set_default",
  n: "set_null",
  r: "restrict",
} as const satisfies Record<string, ForeignKeyAction>;

const POLICY_COMMAND_CODES = {
  "*": "all",
  a: "insert",
  d: "delete",
  r: "select",
  w: "update",
} as const satisfies Record<string, TablePolicy["command"]>;

const TRIGGER_ROW = 1;
const TRIGGER_BEFORE = 2;
const TRIGGER_INSTEAD = 64;

const TRIGGER_EVENT_BITS = [
  [4, "insert"],
  [16, "update"],
  [8, "delete"],
  [32, "truncate"],
] as const satisfies readonly (readonly [number, TableTrigger["events"][number]])[];

const relationSchema = z.object({
  relkind: z.enum(["f", "m", "p", "r", "v"]),
  rls_enabled: z.boolean(),
  rls_forced: z.boolean(),
});

const indexSchema = z.object({
  columns: z.array(z.string()),
  include: z.array(z.string()),
  is_primary: z.boolean(),
  is_unique: z.boolean(),
  method: z.string(),
  name: z.string(),
  predicate: z.string().nullable(),
});

const actionSchema = z.enum(["a", "c", "d", "n", "r"]);

const constraintSchema = z.discriminatedUnion("contype", [
  z.object({ columns: z.array(z.string()), contype: z.literal("p"), name: z.string() }),
  z.object({ columns: z.array(z.string()), contype: z.literal("u"), name: z.string() }),
  z.object({
    columns: z.array(z.string()),
    contype: z.literal("f"),
    name: z.string(),
    on_delete: actionSchema,
    on_update: actionSchema,
    target_columns: z.array(z.string()),
    target_schema: z.string(),
    target_table: z.string(),
  }),
  z.object({ contype: z.literal("c"), expression: z.string(), name: z.string() }),
  z.object({ contype: z.literal("x"), definition: z.string(), name: z.string() }),
]);

const triggerSchema = z.object({
  definition: z.string(),
  enabled: z.string(),
  function: z.string(),
  name: z.string(),
  type: z.number(),
});

const policySchema = z.object({
  command: z.enum(["*", "a", "d", "r", "w"]),
  name: z.string(),
  permissive: z.boolean(),
  roles: z.array(z.string()),
  using_expression: z.string().nullable(),
  with_check: z.string().nullable(),
});

const enumSchema = z.object({
  column: z.string(),
  type: z.string(),
  type_name: z.string(),
  type_schema: z.string(),
  values: z.array(z.string()),
});

const TARGET = "(SELECT oid FROM target)";

const columnsOf = (keys: string, relation: string) => `array(
      SELECT a.attname::text FROM unnest(${keys}) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid = ${relation} AND a.attnum = k.attnum
      ORDER BY k.ord
    )`;

const indexColumns = (from: string, to: string) => `array(
      SELECT CASE WHEN i.indkey[k.ord - 1] = 0 THEN pg_get_indexdef(i.indexrelid, k.ord, true)
        ELSE (SELECT a.attname::text FROM pg_catalog.pg_attribute a
          WHERE a.attrelid = i.indrelid AND a.attnum = i.indkey[k.ord - 1]) END
      FROM generate_series(${from}, ${to}) AS k(ord) ORDER BY k.ord
    )`;

const INDEXES_SQL = `
    SELECT ic.relname::text AS name, am.amname::text AS method,
      i.indisunique AS is_unique, i.indisprimary AS is_primary,
      ${indexColumns("1", "i.indnkeyatts")} AS columns,
      ${indexColumns("i.indnkeyatts + 1", "i.indnatts")} AS include,
      pg_get_expr(i.indpred, i.indrelid, true) AS predicate
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
    JOIN pg_catalog.pg_am am ON am.oid = ic.relam
    WHERE i.indrelid = ${TARGET}
    ORDER BY i.indisprimary DESC, ic.relname
    LIMIT $3::text::int8`;

const CONSTRAINTS_SQL = `
    SELECT con.conname::text AS name, con.contype::text AS contype,
      ${columnsOf("con.conkey", "con.conrelid")} AS columns,
      ${columnsOf("con.confkey", "con.confrelid")} AS target_columns,
      tn.nspname::text AS target_schema, tc.relname::text AS target_table,
      con.confupdtype::text AS on_update, con.confdeltype::text AS on_delete,
      pg_get_expr(con.conbin, con.conrelid, true) AS expression,
      pg_get_constraintdef(con.oid, true) AS definition
    FROM pg_catalog.pg_constraint con
    LEFT JOIN pg_catalog.pg_class tc ON tc.oid = con.confrelid
    LEFT JOIN pg_catalog.pg_namespace tn ON tn.oid = tc.relnamespace
    WHERE con.conrelid = ${TARGET} AND con.contype IN ('p', 'f', 'u', 'c', 'x')
    ORDER BY array_position(ARRAY['p', 'f', 'u', 'c', 'x'], con.contype::text), con.conname
    LIMIT $3::text::int8`;

const TRIGGERS_SQL = `
    SELECT t.tgname::text AS name, t.tgtype::int AS type, t.tgenabled::text AS enabled,
      t.tgfoid::regproc::text AS function, pg_get_triggerdef(t.oid, true) AS definition
    FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = ${TARGET} AND NOT t.tgisinternal
    ORDER BY t.tgname
    LIMIT $3::text::int8`;

const POLICIES_SQL = `
    SELECT p.polname::text AS name, p.polcmd::text AS command, p.polpermissive AS permissive,
      array(
        SELECT CASE WHEN r.oid = 0 THEN 'public' ELSE pg_get_userbyid(r.oid)::text END
        FROM unnest(p.polroles) AS r(oid) ORDER BY 1
      ) AS roles,
      pg_get_expr(p.polqual, p.polrelid, true) AS using_expression,
      pg_get_expr(p.polwithcheck, p.polrelid, true) AS with_check
    FROM pg_catalog.pg_policy p
    WHERE p.polrelid = ${TARGET}
    ORDER BY p.polname
    LIMIT $3::text::int8`;

const ENUMS_SQL = `
    SELECT a.attname::text AS column, format_type(e.oid, NULL) AS type,
      (SELECT n.nspname::text FROM pg_catalog.pg_type t
        JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace WHERE t.oid = e.oid) AS type_schema,
      (SELECT t.typname::text FROM pg_catalog.pg_type t WHERE t.oid = e.oid) AS type_name,
      array(
        SELECT l.enumlabel::text FROM pg_catalog.pg_enum l
        WHERE l.enumtypid = e.oid ORDER BY l.enumsortorder
      ) AS values
    FROM pg_catalog.pg_attribute a
    CROSS JOIN LATERAL (
      WITH RECURSIVE chain(oid, depth) AS (
        SELECT a.atttypid, 0
        UNION ALL
        SELECT CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.typelem END, chain.depth + 1
        FROM chain JOIN pg_catalog.pg_type t ON t.oid = chain.oid
        WHERE chain.depth < 10 AND (t.typtype = 'd' OR (t.typcategory = 'A' AND t.typelem <> 0))
      )
      SELECT t.oid FROM chain JOIN pg_catalog.pg_type t ON t.oid = chain.oid
      WHERE t.typtype = 'e' LIMIT 1
    ) AS e
    WHERE a.attrelid = ${TARGET} AND a.attnum > 0 AND NOT a.attisdropped
      AND has_column_privilege(a.attrelid, a.attnum, 'SELECT')
    ORDER BY a.attnum
    LIMIT $3::text::int8`;

const structureQuery = (schema: string, table: string) =>
  ({
    params: [schema, table, String(MAX_ITEMS)],
    text: `WITH target AS (
    SELECT c.oid, c.relkind::text AS relkind, c.relrowsecurity AS rls_enabled,
      c.relforcerowsecurity AS rls_forced
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND has_schema_privilege(n.oid, 'USAGE')
  )
  SELECT (SELECT row_to_json(r)::text FROM (SELECT relkind, rls_enabled, rls_forced FROM target) AS r) AS "relation",
    ${jsonArray(INDEXES_SQL)} AS "indexes",
    ${jsonArray(CONSTRAINTS_SQL)} AS "constraints",
    ${jsonArray(TRIGGERS_SQL)} AS "triggers",
    ${jsonArray(POLICIES_SQL)} AS "policies",
    ${jsonArray(ENUMS_SQL)} AS "enums"`,
  }) satisfies SqlQuery;

const hasBit = (mask: number, bit: number) => Math.floor(mask / bit) % 2 === 1;

const timingOf = (type: number) => {
  if (hasBit(type, TRIGGER_INSTEAD)) {
    return "instead_of";
  }

  return hasBit(type, TRIGGER_BEFORE) ? "before" : "after";
};

const toTrigger = (row: z.infer<typeof triggerSchema>) =>
  ({
    definition: row.definition,
    enabled: row.enabled !== "D",
    events: TRIGGER_EVENT_BITS.flatMap(([bit, event]) => (hasBit(row.type, bit) ? [event] : [])),
    function: row.function,
    level: hasBit(row.type, TRIGGER_ROW) ? "row" : "statement",
    name: row.name,
    timing: timingOf(row.type),
  }) satisfies TableTrigger;

const toConstraint = (row: z.infer<typeof constraintSchema>) => {
  switch (row.contype) {
    case "p": {
      return {
        columns: row.columns,
        name: row.name,
        type: "primary_key",
      } satisfies SourceConstraint;
    }

    case "u": {
      return { columns: row.columns, name: row.name, type: "unique" } satisfies SourceConstraint;
    }

    case "f": {
      return {
        columns: row.columns,
        name: row.name,
        onDelete: FOREIGN_KEY_ACTIONS[row.on_delete],
        onUpdate: FOREIGN_KEY_ACTIONS[row.on_update],
        references: {
          columns: row.target_columns,
          schema: row.target_schema,
          table: row.target_table,
        },
        type: "foreign_key",
      } satisfies SourceConstraint;
    }

    case "c": {
      return {
        expression: row.expression,
        name: row.name,
        type: "check",
      } satisfies SourceConstraint;
    }

    case "x": {
      return {
        definition: row.definition,
        name: row.name,
        type: "exclusion",
      } satisfies SourceConstraint;
    }

    default: {
      return row satisfies never;
    }
  }
};

/** Null when the table isn't there, or the role can no longer see its schema. */
export const readTableStructure = async (
  scope: TransactionScope,
  schema: string,
  table: string,
) => {
  const [row] = await scope.query(structureQuery(schema, table));

  if (!row) {
    throw queryError("Reading the table's structure returned no result.");
  }

  if (row.relation === null || row.relation === undefined) {
    return null;
  }

  const relation = relationSchema.safeParse(JSON.parse(row.relation));

  if (!relation.success) {
    throw queryError("Reading the table's structure returned an unexpected shape.", relation.error);
  }

  return {
    constraints: parseRows(row.constraints, constraintSchema).map(toConstraint),
    enums: parseRows(row.enums, enumSchema).map((column) => ({
      column: column.column,
      type: column.type,
      typeName: column.type_name,
      typeSchema: column.type_schema,
      values: column.values,
    })),
    indexes: parseRows(row.indexes, indexSchema).map((index) => ({
      columns: index.columns,
      include: index.include,
      method: index.method,
      name: index.name,
      predicate: index.predicate,
      primary: index.is_primary,
      unique: index.is_unique,
    })),
    kind: RELATION_KINDS[relation.data.relkind],
    rowLevelSecurity: {
      enabled: relation.data.rls_enabled,
      forced: relation.data.rls_forced,
      policies: parseRows(row.policies, policySchema).map((policy) => ({
        command: POLICY_COMMAND_CODES[policy.command],
        name: policy.name,
        permissive: policy.permissive,
        roles: policy.roles,
        using: policy.using_expression,
        withCheck: policy.with_check,
      })),
    },
    schema,
    table,
    triggers: parseRows(row.triggers, triggerSchema).map(toTrigger),
  } satisfies SourceTableStructure;
};
