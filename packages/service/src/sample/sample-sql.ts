// DDL takes no parameters, so every name and the password are checked before they are inlined.
import { quoteIdent, quoteLiteral } from "../datasource/sql";

const SAMPLE_NAME = /^sample_[0-9a-f]{16}$/u;
/** A base64url HMAC (`samplePassword`): nothing a literal needs escaped. */
const PASSWORD = /^[\w-]{32,}$/u;

/** The rest is when it was built (epoch milliseconds). */
const SAMPLE_COMMENT_PREFIX = "dataembed sample";

const SAMPLE_CONNECTION_LIMIT = 4;

const checkedName = (name: string) => {
  if (!SAMPLE_NAME.test(name)) {
    throw new Error(`"${name}" is not a sample name.`);
  }
  return name;
};

/** 5 s at most: other builds and drops of this sample hold the same lock until they end. */
const lockStatements = (name: string) => [
  "SET LOCAL lock_timeout = '5s'",
  `SELECT pg_advisory_xact_lock(hashtext(${quoteLiteral(name)}))`,
];

/**
 * A sample's tables are too small for autovacuum to analyze, and unanalyzed they have no row
 * estimate to show. Only this schema's: a bare ANALYZE walks every table on the shared server.
 */
const analyzeStatement = (name: string) => `DO $$
DECLARE
  sample_table record;
BEGIN
  FOR sample_table IN
    SELECT schemaname, tablename FROM pg_catalog.pg_tables WHERE schemaname = ${quoteLiteral(name)}
  LOOP
    EXECUTE format('ANALYZE %I.%I', sample_table.schemaname, sample_table.tablename);
  END LOOP;
END $$`;

export interface SampleBuild {
  database: string;
  builtAt: Date;
  name: string;
  password: string;
  sql: string;
}

/**
 * The role owns the schema and runs the sample's SQL in it, so its tables are its own. The admin is
 * granted the role, which Postgres 16 requires of a non-superuser to create a schema for it.
 */
export const buildSampleStatements = (build: SampleBuild) => {
  const name = checkedName(build.name);
  if (!PASSWORD.test(build.password)) {
    throw new Error("A sample password is a base64url HMAC.");
  }
  const role = quoteIdent(name);
  const options = `LOGIN NOINHERIT CONNECTION LIMIT ${String(SAMPLE_CONNECTION_LIMIT)} PASSWORD ${quoteLiteral(build.password)}`;
  return [
    ...lockStatements(name),
    "REVOKE ALL ON SCHEMA public FROM PUBLIC",
    `REVOKE CREATE, TEMPORARY ON DATABASE ${quoteIdent(build.database)} FROM PUBLIC`,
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
    `GRANT CONNECT ON DATABASE ${quoteIdent(build.database)} TO ${role}`,
    `DROP SCHEMA IF EXISTS ${role} CASCADE`,
    `CREATE SCHEMA ${role} AUTHORIZATION ${role}`,
    `COMMENT ON SCHEMA ${role} IS ${quoteLiteral(`${SAMPLE_COMMENT_PREFIX} ${String(build.builtAt.getTime())}`)}`,
    `SET LOCAL ROLE ${role}`,
    `SET LOCAL search_path = ${role}`,
    build.sql,
    analyzeStatement(name),
    "RESET ROLE",
  ];
};

/** Unless built after `builtBy`: a late drop must not take a sample built since. */
export const dropSampleStatements = (sampleName: string, builtBy: Date) => {
  const name = checkedName(sampleName);
  const role = quoteIdent(name);
  const builtAt = `substring(obj_description(oid, 'pg_namespace') FROM ${quoteLiteral(`^${SAMPLE_COMMENT_PREFIX} ([0-9]+)$`)})::int8`;
  return [
    ...lockStatements(name),
    `DO $$ BEGIN
  IF COALESCE((SELECT ${builtAt} FROM pg_catalog.pg_namespace WHERE nspname = ${quoteLiteral(name)}), 0) <= ${String(builtBy.getTime())} THEN
    DROP SCHEMA IF EXISTS ${role} CASCADE;
    IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = ${quoteLiteral(name)}) THEN
      DROP OWNED BY ${role};
      DROP ROLE ${role};
    END IF;
  END IF;
END $$`,
  ];
};
