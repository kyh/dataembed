import { quoteIdent, quoteLiteral } from "../postgres/sql.ts";

const SAMPLE_NAME = /^sample_[0-9a-f]{16}$/u;
const PASSWORD = /^[\w-]{32,}$/u;

const SAMPLE_COMMENT_PREFIX = "dataembed sample";

const SAMPLE_CONNECTION_LIMIT = 4;

const checkedName = (name: string) => {
  if (!SAMPLE_NAME.test(name)) {
    throw new Error(`"${name}" is not a sample name.`);
  }

  return name;
};

const lockStatements = (name: string) => [
  "SET LOCAL lock_timeout = '5s'",
  `SELECT pg_advisory_xact_lock(hashtext(${quoteLiteral(name)}))`,
];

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

const ownerOf = (name: string) => `${name}_owner`;

const roleStatement = (name: string, options: string) => `DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = ${quoteLiteral(name)}) THEN
    ALTER ROLE ${quoteIdent(name)} WITH ${options};
  ELSE
    CREATE ROLE ${quoteIdent(name)} WITH ${options};
  END IF;
END $$`;

/**
 * A role that can't log in owns the schema and runs the sample's SQL in it; the role dataembed
 * logs in as only reads and writes its rows, so it passes the check every connection must
 * (`assertNoDdlRights`). The admin is granted both, which Postgres 16 requires of a non-superuser
 * to create a schema for one and to drop what they own.
 */
export const buildSampleStatements = (build: SampleBuild) => {
  const name = checkedName(build.name);

  if (!PASSWORD.test(build.password)) {
    throw new Error("A sample password is a base64url HMAC.");
  }

  const role = quoteIdent(name);
  const owner = quoteIdent(ownerOf(name));
  const login = `LOGIN NOINHERIT CONNECTION LIMIT ${String(SAMPLE_CONNECTION_LIMIT)} PASSWORD ${quoteLiteral(build.password)}`;

  return [
    ...lockStatements(name),
    "REVOKE ALL ON SCHEMA public FROM PUBLIC",
    `REVOKE CREATE, TEMPORARY ON DATABASE ${quoteIdent(build.database)} FROM PUBLIC`,
    roleStatement(ownerOf(name), "NOLOGIN"),
    roleStatement(name, login),
    `GRANT ${owner}, ${role} TO CURRENT_USER`,
    `ALTER ROLE ${role} SET search_path = ${role}`,
    `ALTER ROLE ${role} SET statement_timeout = '15s'`,
    `ALTER ROLE ${role} SET idle_in_transaction_session_timeout = '60s'`,
    `GRANT CONNECT ON DATABASE ${quoteIdent(build.database)} TO ${role}`,
    `DROP SCHEMA IF EXISTS ${role} CASCADE`,
    `CREATE SCHEMA ${role} AUTHORIZATION ${owner}`,
    `COMMENT ON SCHEMA ${role} IS ${quoteLiteral(`${SAMPLE_COMMENT_PREFIX} ${String(build.builtAt.getTime())}`)}`,
    `SET LOCAL ROLE ${owner}`,
    `SET LOCAL search_path = ${role}`,
    build.sql,
    analyzeStatement(name),
    `GRANT USAGE ON SCHEMA ${role} TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${role} TO ${role}`,
    `GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${role} TO ${role}`,
    "RESET ROLE",
  ];
};

const dropRole = (
  name: string,
) => `IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = ${quoteLiteral(name)}) THEN
      DROP OWNED BY ${quoteIdent(name)};
      DROP ROLE ${quoteIdent(name)};
    END IF;`;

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
    ${dropRole(name)}
    ${dropRole(ownerOf(name))}
  END IF;
END $$`,
  ];
};
