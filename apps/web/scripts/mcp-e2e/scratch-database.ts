/**
 * The customer database the e2e connects as a data source: a scratch schema `mcp_e2e` with two
 * tables, the second referencing the first, one of numbers and one of projects, in the dev Postgres
 * (`POSTGRES_URL`). The dev server must allow private hosts
 * (`DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`) to reach it.
 */
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";

export const SCRATCH_SCHEMA = "mcp_e2e";

/** How a data source signs in to the dev Postgres: the `connection` its procedures take. */
export const scratchConnection = () => {
  const url = new URL(process.env.POSTGRES_URL ?? "");
  return {
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || 5432),
    sslMode: "disable",
    username: decodeURIComponent(url.username),
  } as const;
};

/** Drops the schema if it is there, without Postgres's notices about what went with it. */
const dropSchema = () =>
  db.transaction(async (tx) => {
    await tx.execute(sql.raw("SET LOCAL client_min_messages TO warning"));
    await tx.execute(sql.raw(`DROP SCHEMA IF EXISTS ${SCRATCH_SCHEMA} CASCADE`));
  });

/**
 * Creates the schema afresh, with a few rows: `accounts`, `contacts` (→ accounts), `measures`,
 * whose numbers use every digit their columns hold, and an empty `projects` (→ accounts) with a
 * column of each kind the agent works with.
 */
export const createScratchDatabase = async () => {
  await dropSchema();
  await db.execute(sql.raw(`CREATE SCHEMA ${SCRATCH_SCHEMA}`));
  await db.execute(
    sql.raw(
      `CREATE TABLE ${SCRATCH_SCHEMA}.accounts (id serial PRIMARY KEY, name text NOT NULL, domain text)`,
    ),
  );
  await db.execute(
    sql.raw(
      `CREATE TABLE ${SCRATCH_SCHEMA}.contacts (id serial PRIMARY KEY, account_id integer REFERENCES ${SCRATCH_SCHEMA}.accounts (id), email text NOT NULL)`,
    ),
  );
  await db.execute(
    sql.raw(
      `INSERT INTO ${SCRATCH_SCHEMA}.accounts (name, domain) VALUES ('Initech', 'initech.example'), ('Hooli', 'hooli.example')`,
    ),
  );
  await db.execute(
    sql.raw(
      `INSERT INTO ${SCRATCH_SCHEMA}.contacts (account_id, email) VALUES (1, 'peter@initech.example'), (1, 'milton@initech.example'), (2, 'gavin@hooli.example')`,
    ),
  );
  await db.execute(
    sql.raw(
      `CREATE TABLE ${SCRATCH_SCHEMA}.measures (id serial PRIMARY KEY, count bigint, ratio float8, amount numeric)`,
    ),
  );
  await db.execute(
    sql.raw(
      `INSERT INTO ${SCRATCH_SCHEMA}.measures (count, ratio, amount) VALUES (1234567890123456, 123456789.1234567, 1234567890.123456), (9007199254740993, 1.2345678901234566e-07, 0.5), (1, 0.30000000000000004, 0.25)`,
    ),
  );
  await db.execute(
    sql.raw(
      `CREATE TABLE ${SCRATCH_SCHEMA}.projects (id serial PRIMARY KEY, name text NOT NULL, notes text, stage text CHECK (stage IN ('lead', 'won')), budget numeric, company integer REFERENCES ${SCRATCH_SCHEMA}.accounts (id), headcount integer)`,
    ),
  );
};

/** Drops the schema and closes the pool, so the script can exit. */
export const dropScratchDatabase = async () => {
  await dropSchema();
  await db.$client.end();
};
