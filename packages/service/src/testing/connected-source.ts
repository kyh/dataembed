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

export interface ConnectedFixture {
  /** A direct connection to the customer database, for setup and ground truth. */
  customer: postgres.Sql;
  dataSourceId: string;
  /** Imports more tables of the schema (already-imported ones are returned as they are). */
  importMore: (tables: readonly string[]) => Promise<void>;
  /** The workspace the data source belongs to. */
  owner: TestWorkspace;
  /**
   * Removes the workspace, drops the schema and ends the customer connection, each step whichever
   * failed before it: call it once (a retry would find the connection ended).
   */
  remove: () => Promise<void>;
  schema: string;
  /** The schema name, quoted for SQL. */
  S: string;
}

/** The customer database's URL (for a proxy in front of it, see `pg-proxy.ts`). */
export const customerDatabaseUrl = () =>
  process.env.TEST_DATASOURCE_URL ??
  process.env.TEST_POSTGRES_URL ??
  "postgresql://placeholder@127.0.0.1:5432/placeholder";

/** Where the customer database is and who connects to it, decoded from its URL. */
export const customerEndpoint = () => {
  const url = new URL(customerDatabaseUrl());
  return {
    database: decodeURIComponent(url.pathname.slice(1)),
    host: url.hostname,
    password: decodeURIComponent(url.password),
    port: Number(url.port || "5432"),
    username: decodeURIComponent(url.username),
  };
};

/**
 * Connection details for the customer database, as `dataSources.create` takes them (the nested
 * `connection`, TLS off: a local server); `via` reaches it through another host and port (a
 * proxy in front of it).
 */
export const customerConnection = (schema: string, via?: { host: string; port: number }) => ({
  accessMode: "read_write" as const,
  connection: {
    ...customerEndpoint(),
    ...via,
    ca: null,
    kind: "postgres" as const,
    sslMode: "disable" as const,
  },
  schemas: [schema],
});

/**
 * Creates the schema, runs `fixtureSql(S)` in it (S is the quoted schema name), connects it as a
 * data source of a fresh workspace and imports `tables`. `via` connects the data source through
 * another host and port (a proxy in front of the customer database). A setup that fails undoes
 * what it did (the schema, the workspace, the customer connection) and rethrows.
 */
export const createConnectedFixture = async (
  fixtureSql: (S: string) => string,
  tables: readonly string[],
  { via }: { via?: { host: string; port: number } } = {},
): Promise<ConnectedFixture> => {
  const schema = `crm_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;
  const customer = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  let owner: TestWorkspace | undefined;
  // Every step runs, whichever failed before it.
  const remove = async () => {
    try {
      await owner?.remove();
    } finally {
      try {
        await customer.unsafe(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
      } finally {
        await customer.end({ timeout: 1 });
      }
    }
  };
  try {
    await customer.unsafe(`CREATE SCHEMA ${S}`);
    await customer.unsafe(fixtureSql(S));
    const created = await createTestWorkspace();
    owner = created;
    const { dataSource } = await createDataSource(created.workspace, {
      ...customerConnection(schema, via),
      name: `Fixture ${schema}`,
    });
    const importMore = async (names: readonly string[]) => {
      if (names.length > 0) {
        await importTables(created.workspace, {
          dataSource: dataSource.id,
          tables: names.map((table) => ({ schema, table })),
        });
      }
    };
    await importMore(tables);
    return { S, customer, dataSourceId: dataSource.id, importMore, owner: created, remove, schema };
  } catch (error) {
    // The setup's own failure is what the suite reports.
    await remove().catch(() => null);
    throw error;
  }
};
