/**
 * Integration-test fixture for a connected ("bring your own") Postgres: a throwaway schema in the
 * customer database (`customer-database.ts`), a test workspace, and a read-write data source
 * pointing at that schema, its tables browsed. Only for `*.test.ts` files that run against a real
 * Postgres; import `./test-env` first.
 */
import { randomBytes } from "node:crypto";

import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { createDataSource } from "../crm/data-sources";
import { syncDataSource } from "../crm/table-sync";
import { customerConnection, customerDatabaseUrl } from "./customer-database";
import type { TestWorkspace } from "./workspace-fixture";
import { connectSalesSample, createTestWorkspace } from "./workspace-fixture";

export interface ConnectedFixture {
  /** A direct connection to the customer database, for setup and ground truth. */
  customer: postgres.Sql;
  dataSourceId: string;
  /** Reads the schema's tables again (`syncDataSource`): tables made since become objects. */
  sync: () => Promise<void>;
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

/**
 * A view `held_<table>` whose reads wait for `holdReads`, so a test keeps a read in flight for as
 * long as it needs and order, not a sleep outlasting the work, proves what happens meanwhile. The
 * wait turns `lock_timeout` off: a source transaction's would give up after 5 s. Its
 * `statement_timeout` still ends the wait, so a delete that waits for the read fails its test
 * instead of hanging it.
 */
export const heldViewSql = (S: string, table: string) => `
CREATE FUNCTION ${S}.read_gate() RETURNS void LANGUAGE sql SET lock_timeout = 0 AS $$
  SELECT pg_advisory_xact_lock(hashtext('${S}'))
$$;
CREATE VIEW ${S}.held_${table} AS
  SELECT ${table}.* FROM ${S}.${table} CROSS JOIN ${S}.read_gate() AS gate;
`;

/**
 * Holds the reads of `heldViewSql`'s view in `S` until `release`. The lock is its own connection's,
 * so `customer` stays free to see them `waiting`.
 */
export const holdReads = async (customer: postgres.Sql, S: string) => {
  const holder = postgres(customerDatabaseUrl(), { max: 1, onnotice: () => null });
  await holder.unsafe("SELECT pg_advisory_lock(hashtext($1))", [S]);
  return {
    release: () => holder.end({ timeout: 1 }),
    waiting: async () => {
      const rows = await customer.unsafe(
        "SELECT 1 FROM pg_stat_activity WHERE wait_event = 'advisory' AND query LIKE $1",
        [`%${S}%`],
      );
      return rows.length > 0;
    },
  };
};

/**
 * Creates the schema, runs `fixtureSql(S)` in it (S is the quoted schema name) and connects it as
 * a data source of a fresh workspace, which makes each of its tables an object. `sales` gives the
 * workspace the Sales sample first (`connectSalesSample`), so its names are taken before the
 * fixture's tables are named. `via` connects the data source through another host and port (a
 * proxy in front of the customer database). A setup that fails undoes what it did (the schema,
 * the workspace, the customer connection) and rethrows.
 */
export const createConnectedFixture = async (
  fixtureSql: (S: string) => string,
  { sales = false, via }: { sales?: boolean; via?: { host: string; port: number } } = {},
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
    if (sales) {
      await connectSalesSample(created.organizationId);
    }
    const { dataSource } = await createDataSource(created.workspace, {
      ...customerConnection(schema, via),
      name: `Fixture ${schema}`,
    });
    if (dataSource.lastError !== null) {
      throw new Error(`The fixture's tables couldn't be read: ${dataSource.lastError}`);
    }
    const sync = async () => {
      const row = await db.query.dataSource.findFirst({ where: { id: dataSource.id } });
      if (!row) {
        throw new Error("The fixture's data source is gone.");
      }
      await syncDataSource(row);
    };
    return { S, customer, dataSourceId: dataSource.id, owner: created, remove, schema, sync };
  } catch (error) {
    // The setup's own failure is what the suite reports.
    await remove().catch(() => null);
    throw error;
  }
};
