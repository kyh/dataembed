/**
 * Integration-test fixture for a connected ("bring your own") Postgres: a throwaway schema in the
 * customer database (TEST_DATASOURCE_URL, else TEST_POSTGRES_URL), a test workspace, and a
 * read-write data source pointing at that schema with the given tables imported. Only for
 * `*.test.ts` files that run against a real Postgres; import `./test-env` first.
 */
import { randomBytes } from "node:crypto";

import postgres from "postgres";

import { createDataSource } from "../crm/data-sources";
import { importTables } from "../crm/import";
import type { TestWorkspace } from "./workspace-fixture";
import { createTestWorkspace } from "./workspace-fixture";

const customerUrl = process.env.TEST_DATASOURCE_URL ?? process.env.TEST_POSTGRES_URL;

/** `skip` option for suites that need both the app database and a customer database. */
export const connectedSuiteSkip =
  process.env.TEST_POSTGRES_URL && customerUrl ? false : "TEST_POSTGRES_URL is unset";

export interface ConnectedFixture {
  /** A direct connection to the customer database, for setup and ground truth. */
  customer: postgres.Sql;
  dataSourceId: string;
  /** Imports more tables of the schema (already-imported ones are returned as they are). */
  importMore: (tables: readonly string[]) => Promise<void>;
  /** Drops the schema and the workspace, and closes the customer connection. */
  owner: TestWorkspace;
  remove: () => Promise<void>;
  schema: string;
  /** The schema name, quoted for SQL. */
  S: string;
}

/** The customer database's URL (for a proxy in front of it, see `pg-proxy.ts`). */
export const customerDatabaseUrl = () =>
  customerUrl ?? "postgresql://placeholder@127.0.0.1:5432/placeholder";

/** Connection details for the customer database, as `dataSources.create` takes them. */
export const customerConnection = (schema: string) => {
  const url = new URL(customerDatabaseUrl());
  return {
    accessMode: "read_write" as const,
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || "5432"),
    schemas: [schema],
    sslMode: "disable" as const,
    username: decodeURIComponent(url.username),
  };
};

/**
 * Creates the schema, runs `fixtureSql(S)` in it (S is the quoted schema name), connects it as a
 * data source of a fresh workspace and imports `tables`. `via` connects the data source through
 * another host and port (a proxy in front of the customer database).
 */
export const createConnectedFixture = async (
  fixtureSql: (S: string) => string,
  tables: readonly string[],
  { via }: { via?: { host: string; port: number } } = {},
): Promise<ConnectedFixture> => {
  const schema = `crm_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  const customer = postgres(customerUrl ?? "", { max: 1, onnotice: () => null });
  await customer.unsafe(`CREATE SCHEMA ${S}`);
  await customer.unsafe(fixtureSql(S));
  const owner = await createTestWorkspace();
  const { dataSource } = await createDataSource(owner.workspace, {
    ...customerConnection(schema),
    ...via,
    name: `Fixture ${schema}`,
  });
  const importMore = async (names: readonly string[]) => {
    if (names.length > 0) {
      await importTables(owner.workspace, {
        dataSource: dataSource.id,
        tables: names.map((table) => ({ schema, table })),
      });
    }
  };
  await importMore(tables);
  return {
    S,
    customer,
    dataSourceId: dataSource.id,
    importMore,
    owner,
    remove: async () => {
      await owner.remove();
      await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
      await customer.end();
    },
    schema,
  };
};
