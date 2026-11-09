// A scratch schema in the dev Postgres: the dev server needs DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true.
import { sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";

export const SCRATCH_SCHEMA = "mcp_e2e";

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

const dropSchema = () =>
  db.transaction(async (tx) => {
    await tx.execute(sql.raw("SET LOCAL client_min_messages TO warning"));
    await tx.execute(sql.raw(`DROP SCHEMA IF EXISTS ${SCRATCH_SCHEMA} CASCADE`));
  });

/**
 * `measures` uses every digit its columns hold; `projects` has each column kind the agent uses;
 * `visits` has no key until the agent sets one.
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
  await db.execute(
    sql.raw(`CREATE TABLE ${SCRATCH_SCHEMA}.visits (code text NOT NULL, note text)`),
  );
  await db.execute(
    sql.raw(
      `INSERT INTO ${SCRATCH_SCHEMA}.visits (code, note) VALUES ('v-1', 'first'), ('v-2', NULL)`,
    ),
  );
};

/** Drops the schema and closes the pool, so the script can exit. */
export const dropScratchDatabase = async () => {
  await dropSchema();
  await db.$client.end();
};
