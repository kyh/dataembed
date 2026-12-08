import { z } from "zod";

import { connectionError } from "./errors.ts";
import { firstRow } from "./operation.ts";
import type { SqlQuery } from "./sql.ts";
import type { Transaction } from "./transaction.ts";

const SHOWN = 3;

const DDL_RIGHTS_QUERY: SqlQuery = {
  params: [],
  text: `WITH mine AS (
  SELECT oid, rolsuper, rolcreaterole, rolcreatedb FROM pg_catalog.pg_roles
  WHERE pg_catalog.pg_has_role(oid, 'MEMBER')
), me AS (
  SELECT bool_or(rolsuper) AS rolsuper, bool_or(rolcreaterole) AS rolcreaterole,
    bool_or(rolcreatedb) AS rolcreatedb
  FROM mine
), spaces AS (
  SELECT oid, nspname, nspowner FROM pg_catalog.pg_namespace
  WHERE nspname !~ '^pg_' AND nspname <> 'information_schema'
), tables AS (
  SELECT pg_catalog.quote_ident(s.nspname) || '.' || pg_catalog.quote_ident(c.relname) AS name
  FROM pg_catalog.pg_class c JOIN spaces s ON s.oid = c.relnamespace
  WHERE c.relowner IN (SELECT oid FROM mine) AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
)
SELECT pg_catalog.json_build_object(
  'superuser', coalesce((SELECT rolsuper FROM me), false),
  'createsRoles', coalesce((SELECT rolcreaterole FROM me), false),
  'createsDatabases', coalesce((SELECT rolcreatedb FROM me), false),
  'ownsDatabase', (SELECT pg_catalog.pg_has_role(datdba, 'MEMBER') FROM pg_catalog.pg_database WHERE datname = pg_catalog.current_database()),
  'createsSchemas', EXISTS (SELECT FROM mine WHERE pg_catalog.has_database_privilege(mine.oid, pg_catalog.current_database(), 'CREATE')),
  'ownedSchemas', ARRAY(SELECT pg_catalog.quote_ident(nspname) FROM spaces WHERE nspowner IN (SELECT oid FROM mine) ORDER BY 1),
  'creatableSchemas', ARRAY(SELECT pg_catalog.quote_ident(nspname) FROM spaces s WHERE EXISTS (SELECT FROM mine WHERE pg_catalog.has_schema_privilege(mine.oid, s.oid, 'CREATE')) ORDER BY 1),
  'ownedTables', ARRAY(SELECT name FROM tables ORDER BY 1 LIMIT ${String(SHOWN)}),
  'ownedTableCount', (SELECT count(*) FROM tables),
  'ownedOtherCount',
    (SELECT count(*) FROM pg_catalog.pg_class c JOIN spaces s ON s.oid = c.relnamespace
      WHERE c.relowner IN (SELECT oid FROM mine) AND c.relkind IN ('S', 'c'))
    + (SELECT count(*) FROM pg_catalog.pg_proc p JOIN spaces s ON s.oid = p.pronamespace
      WHERE p.proowner IN (SELECT oid FROM mine))
    + (SELECT count(*) FROM pg_catalog.pg_type t JOIN spaces s ON s.oid = t.typnamespace
      WHERE t.typowner IN (SELECT oid FROM mine) AND t.typrelid = 0 AND t.typcategory <> 'A')
)::text AS "rights"`,
};

const rightsSchema = z.object({
  createsDatabases: z.boolean(),
  createsRoles: z.boolean(),
  createsSchemas: z.boolean(),
  creatableSchemas: z.array(z.string()),
  ownedOtherCount: z.coerce.number(),
  ownedSchemas: z.array(z.string()),
  ownedTableCount: z.coerce.number(),
  ownedTables: z.array(z.string()),
  ownsDatabase: z.boolean().nullable(),
  superuser: z.boolean(),
});

type DdlRights = z.infer<typeof rightsSchema>;

const listed = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;

const plural = (count: number, one: string, many: string) =>
  `${String(count)} ${count === 1 ? one : many}`;

const someOf = (names: readonly string[], count = names.length) =>
  listed(count > SHOWN ? [...names.slice(0, SHOWN), `${String(count - SHOWN)} more`] : names);

const tablesOwned = ({ ownedTableCount, ownedTables }: DdlRights) =>
  ownedTableCount === 0
    ? []
    : [
        `owns ${ownedTableCount === 1 ? "table" : "tables"} ${someOf(ownedTables, ownedTableCount)}`,
      ];

/** What the role could do to the schema, each as "it …" would end; empty when it can do none. */
export const ddlRightsOf = (rights: DdlRights) => {
  if (rights.superuser) {
    return ["is a superuser"];
  }

  return [
    ...(rights.ownsDatabase === true ? ["owns the database"] : []),
    ...(rights.ownedSchemas.length > 0
      ? [
          `owns ${rights.ownedSchemas.length === 1 ? "schema" : "schemas"} ${someOf(rights.ownedSchemas)}`,
        ]
      : []),
    ...tablesOwned(rights),
    ...(rights.ownedOtherCount > 0
      ? [
          `owns ${plural(rights.ownedOtherCount, "function, type or sequence", "functions, types or sequences")}`,
        ]
      : []),
    ...(rights.createsSchemas ? ["can create schemas"] : []),
    ...(rights.creatableSchemas.length > 0
      ? [`can create tables in ${someOf(rights.creatableSchemas)}`]
      : []),
    ...(rights.createsRoles ? ["can create roles"] : []),
    ...(rights.createsDatabases ? ["can create databases"] : []),
  ];
};

export const ddlRightsMessage = (found: readonly string[]) => {
  const among = found.length > SHOWN ? ", among other rights" : "";

  return `This user can change the schema: it ${listed(found.slice(0, SHOWN))}${among}. Dataembed reads and writes rows, never the schema, so it connects only as a role that can't.`;
};

/**
 * Refuses a role that could run DDL, as a connection failure (`ddl_rights`): `sql.execute` refuses
 * DDL it can see, but a function the role may call runs with the role's rights.
 */
export const assertNoDdlRights = async (tx: Transaction) => {
  const row = await firstRow(tx, DDL_RIGHTS_QUERY);
  const found = ddlRightsOf(rightsSchema.parse(JSON.parse(row?.rights ?? "null")));

  if (found.length > 0) {
    throw connectionError("ddl_rights", ddlRightsMessage(found));
  }
};
