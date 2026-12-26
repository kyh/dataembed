import { quoteIdent, quoteLiteral } from "../postgres/sql.ts";

const DEMO_NAME = /^demo_[0-9a-f]{16}_[a-z0-9_]{1,30}$/u;
const PASSWORD = /^[\w-]{32,}$/u;

const DEMO_COMMENT_PREFIX = "dataembed demo";

export const DEMO_CONNECTION_LIMIT = 4;

const checkedName = (name: string) => {
  if (!DEMO_NAME.test(name)) {
    throw new Error(`"${name}" is not a demo name.`);
  }

  return name;
};

const lockStatement = (name: string) =>
  `SELECT pg_advisory_xact_lock(hashtext(${quoteLiteral(name)}))`;

const lockStatements = (name: string) => ["SET LOCAL lock_timeout = '5s'", lockStatement(name)];

// WARNING: Two demos granting on the database or `public` at once fail with "tuple concurrently updated".
const inTurn = (statements: readonly string[]) => [
  lockStatement("dataembed demo grants"),
  ...statements,
];

const analyzeStatement = (name: string) => `DO $$
DECLARE
  demo_table record;
BEGIN
  FOR demo_table IN
    SELECT schemaname, tablename FROM pg_catalog.pg_tables WHERE schemaname = ${quoteLiteral(name)}
  LOOP
    EXECUTE format('ANALYZE %I.%I', demo_table.schemaname, demo_table.tablename);
  END LOOP;
END $$`;

export interface DemoBuild {
  database: string;
  builtAt: Date;
  connectionLimit: number;
  name: string;
  password: string;
  sql: string;
}

/**
 * The role owns the schema and runs the demo's SQL in it, so its tables are its own. The admin is
 * granted the role, which Postgres 16 requires of a non-superuser to create a schema for it.
 */
export const buildDemoStatements = (build: DemoBuild) => {
  const name = checkedName(build.name);

  if (!PASSWORD.test(build.password)) {
    throw new Error("A demo password is a base64url HMAC.");
  }

  const role = quoteIdent(name);
  const options = `LOGIN NOINHERIT CONNECTION LIMIT ${String(Math.trunc(build.connectionLimit))} PASSWORD ${quoteLiteral(build.password)}`;

  return [
    ...lockStatements(name),
    `DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = ${quoteLiteral(name)}) THEN
    ALTER ROLE ${role} WITH ${options};
  ELSE
    CREATE ROLE ${role} WITH ${options};
  END IF;
END $$`,
    `GRANT ${role} TO CURRENT_USER`,
    `ALTER ROLE ${role} SET search_path = ${role}`,
    `ALTER ROLE ${role} SET statement_timeout = '15s'`,
    `ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '60s'`,
    `DROP SCHEMA IF EXISTS ${role} CASCADE`,
    `CREATE SCHEMA ${role} AUTHORIZATION ${role}`,
    `COMMENT ON SCHEMA ${role} IS ${quoteLiteral(`${DEMO_COMMENT_PREFIX} ${String(build.builtAt.getTime())}`)}`,
    `SET LOCAL ROLE ${role}`,
    `SET LOCAL search_path = ${role}`,
    build.sql,
    analyzeStatement(name),
    "RESET ROLE",
    ...inTurn([
      "REVOKE ALL ON SCHEMA public FROM PUBLIC",
      `REVOKE CREATE, TEMPORARY ON DATABASE ${quoteIdent(build.database)} FROM PUBLIC`,
      `GRANT CONNECT ON DATABASE ${quoteIdent(build.database)} TO ${role}`,
    ]),
  ];
};

/** Unless built after `builtBy`: a late drop must not take a demo built since. */
export const dropDemoStatements = (demoName: string, builtBy: Date) => {
  const name = checkedName(demoName);
  const role = quoteIdent(name);
  const builtAt = `substring(obj_description(oid, 'pg_namespace') FROM ${quoteLiteral(`^${DEMO_COMMENT_PREFIX} ([0-9]+)$`)})::int8`;

  return [
    ...lockStatements(name),
    ...inTurn([
      `DO $$ BEGIN
  IF COALESCE((SELECT ${builtAt} FROM pg_catalog.pg_namespace WHERE nspname = ${quoteLiteral(name)}), 0) <= ${String(builtBy.getTime())} THEN
    DROP SCHEMA IF EXISTS ${role} CASCADE;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = ${quoteLiteral(name)}) THEN
      DROP OWNED BY ${role};
      DROP ROLE ${role};
    END IF;
  END IF;
END $$`,
    ]),
  ];
};
