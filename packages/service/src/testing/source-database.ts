import { runInOrder } from "@repo/contract/run-in-order";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import postgres from "postgres";
import { z } from "zod";

/** Rows read straight from a database, as the JSON values they hold. */
export const jsonRows = (rows: readonly postgres.Row[]) => z.array(jsonObjectSchema).parse(rows);

export const sourceDatabaseUrl = () =>
  process.env.TEST_DATASOURCE_URL ??
  process.env.TEST_POSTGRES_URL ??
  "postgresql://placeholder@127.0.0.1:5432/placeholder";

const endpointOf = (postgresUrl: string) => {
  const url = new URL(postgresUrl);

  return {
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || "5432"),
    username: decodeURIComponent(url.username),
  };
};

/** The admin's: it builds fixtures, and dataembed never connects as it. */
export const sourceEndpoint = () => endpointOf(sourceDatabaseUrl());

const SOURCE_ROLE = "dataembed_test_source";
const SOURCE_ROLE_PASSWORD = "dataembed-test-source";

let sourceRole: Promise<void> | null = null;

/**
 * The role a data source logs in as: rows to read and write in whatever the admin creates, and
 * nothing that passes for DDL (`assertNoDdlRights`). Default privileges reach what the admin makes
 * later; the grants, what it made already. Processes racing to make it take turns.
 */
export const grantSource = async (schemas: readonly string[]) => {
  sourceRole ??= sourceAdmin().begin(async (sql) => {
    await sql.unsafe(`SELECT pg_advisory_xact_lock(hashtext('${SOURCE_ROLE}'))`);
    await sql.unsafe(`DO $$ BEGIN
  CREATE ROLE ${SOURCE_ROLE} LOGIN PASSWORD '${SOURCE_ROLE_PASSWORD}';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`);
    await sql.unsafe(`DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${SOURCE_ROLE}', current_database());
END $$`);
    await sql.unsafe(`ALTER DEFAULT PRIVILEGES GRANT USAGE ON SCHEMAS TO ${SOURCE_ROLE}`);
    await sql.unsafe(
      `ALTER DEFAULT PRIVILEGES GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${SOURCE_ROLE}`,
    );
    await sql.unsafe(`ALTER DEFAULT PRIVILEGES GRANT USAGE ON SEQUENCES TO ${SOURCE_ROLE}`);
  });
  await sourceRole;

  const existing = await sourceAdmin()<{ nspname: string }[]>`
    SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname = ANY(${[...schemas]})`;

  await runInOrder(existing, async ({ nspname: schema }) => {
    const name = `"${schema.replaceAll('"', '""')}"`;
    await sourceAdmin().unsafe(`GRANT USAGE ON SCHEMA ${name} TO ${SOURCE_ROLE}`);
    await sourceAdmin().unsafe(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${name} TO ${SOURCE_ROLE}`,
    );
    await sourceAdmin().unsafe(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA ${name} TO ${SOURCE_ROLE}`);
  });
};

/** How dataembed logs in to the customer database, once `grantSource` made its role. */
export const sourceLogin = () => ({
  ...sourceEndpoint(),
  password: SOURCE_ROLE_PASSWORD,
  username: SOURCE_ROLE,
});

export const sourceConnection = async (schema: string, via?: { host: string; port: number }) => {
  await grantSource([schema]);

  return {
    accessMode: "read_write" as const,
    bridge: null,
    connection: { ...sourceLogin(), ...via, ca: null, sslMode: "disable" as const },
    schemas: [schema],
  };
};

let admin: postgres.Sql | null = null;

export const sourceAdmin = () => {
  admin ??= postgres(sourceDatabaseUrl(), { max: 2, connection: { client_min_messages: "error" } });

  return admin;
};

export const closeSourceAdmin = async () => {
  const open = admin;
  admin = null;
  await open?.end({ timeout: 2 });
};
