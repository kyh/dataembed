/**
 * The statements that build and drop a workspace's sample on the sample server, as text: DDL
 * takes no parameters, so every name and the password are checked before they are inlined.
 * Pure: `sample-database.ts` runs them, each list in one transaction.
 */
import { quoteIdent, quoteLiteral } from "../datasource/postgres/sql";

/** The schema and the login role of one workspace's sample share this name. */
const SAMPLE_NAME = /^sample_[0-9a-f]{16}$/u;
/** A base64url HMAC (`samplePassword`): nothing a literal needs escaped. */
const PASSWORD = /^[\w-]{32,}$/u;

/** How a sample's schema comment starts; the rest is when it was built (epoch milliseconds). */
export const SAMPLE_COMMENT_PREFIX = "dataembed sample";

/** Connections a sample's role may hold at once, whatever its pools ask for. */
export const SAMPLE_CONNECTION_LIMIT = 4;

const checkedName = (name: string) => {
  if (!SAMPLE_NAME.test(name)) {
    throw new Error(`"${name}" is not a sample name.`);
  }
  return name;
};

/**
 * Waits (5 s at most) for any other build or drop of this sample to finish: they hold the same
 * lock until their transaction ends.
 */
const lockStatements = (name: string) => [
  "SET LOCAL lock_timeout = '5s'",
  `SELECT pg_advisory_xact_lock(hashtext(${quoteLiteral(name)}))`,
];

export interface SampleBuild {
  database: string;
  /** When it is built: its schema's comment says so. */
  builtAt: Date;
  name: string;
  password: string;
  /** The sample's own statements, run as its role on its schema's search path. */
  sql: string;
}

/**
 * Creates the sample's role, or brings it in line (its password, its limits), then builds its
 * schema afresh: the role owns it and runs the sample's SQL in it, so its tables are its own.
 * Other workspaces' samples stay out of reach: nobody but their owner has the public schema or
 * may create in the database. The admin is granted the role, which Postgres 16 requires of a
 * non-superuser before it may create a schema for it or act as it.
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
    "RESET ROLE",
  ];
};

/**
 * Drops a sample's schema with everything in it, then its role (what it owns or was granted
 * first), unless its schema says it was built after `builtBy`: a drop that runs late (after the
 * response) must not take a sample built since for the same workspace.
 */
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
