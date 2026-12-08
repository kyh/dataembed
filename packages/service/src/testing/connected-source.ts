import { randomBytes } from "node:crypto";

import { db } from "@repo/db/drizzle-client";
import postgres from "postgres";

import { connectDataSource } from "../data-source/data-sources.ts";
import { syncRecorded } from "../data-source/table-sync.ts";
import { sourceConnection, sourceDatabaseUrl } from "./source-database.ts";
import type { TestWorkspace } from "./workspace.fixture.ts";
import { connectSalesSample, createTestWorkspace } from "./workspace.fixture.ts";

export interface ConnectedFixture {
  customer: postgres.Sql;
  dataSourceId: string;
  sync: () => Promise<void>;
  owner: TestWorkspace;
  /** Each step runs whichever failed before it; call it once (a retry finds the connection ended). */
  remove: () => Promise<void>;
  schema: string;
  S: string;
}

/**
 * Order, not a sleep outlasting the work, proves what happens meanwhile. `lock_timeout` is off (a
 * source transaction's gives up after 5 s); `statement_timeout` still ends the wait, so a stuck
 * delete fails its test instead of hanging it.
 */
export const heldViewSql = (S: string, table: string) => `
CREATE FUNCTION ${S}.read_gate() RETURNS void LANGUAGE sql SET lock_timeout = 0 AS $$
  SELECT pg_advisory_xact_lock(hashtext('${S}'))
$$;
CREATE VIEW ${S}.held_${table} AS
  SELECT ${table}.* FROM ${S}.${table} CROSS JOIN ${S}.read_gate() AS gate;
`;

/** The lock is its own connection's, so `customer` stays free to see them `waiting`. */
export const holdReads = async (customer: postgres.Sql, S: string) => {
  const holder = postgres(sourceDatabaseUrl(), {
    max: 1,
    connection: { client_min_messages: "error" },
  });

  await holder.unsafe("SELECT pg_advisory_lock(hashtext($1))", [S]);

  return {
    release: async () => {
      await holder.end({ timeout: 1 });
    },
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
 * `sales` gives the workspace the Sales sample first, so its names are taken before the fixture's
 * tables are named. `via` connects through a proxy. A failed setup undoes what it did.
 */
export const createConnectedFixture = async (
  fixtureSql: (S: string) => string,
  { sales = false, via }: { sales?: boolean; via?: { host: string; port: number } } = {},
) => {
  const schema = `crm_it_${randomBytes(4).toString("hex")}`;
  const S = `"${schema}"`;

  const customer = postgres(sourceDatabaseUrl(), {
    max: 1,
    connection: { client_min_messages: "error" },
  });

  let owner: TestWorkspace | undefined;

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
      await connectSalesSample(created.workspaceId);
    }

    const { dataSource } = await connectDataSource(created.workspace, {
      ...(await sourceConnection(schema, via)),
      name: `Fixture ${schema}`,
    });

    if (dataSource.health.state !== "ok") {
      throw new Error(
        `The fixture's tables couldn't be read: ${JSON.stringify(dataSource.health)}`,
      );
    }

    const sync = async () => {
      const row = await db.query.dataSources.findFirst({ where: { id: dataSource.id } });

      if (!row) {
        throw new Error("The fixture's data source is gone.");
      }

      await syncRecorded(row);
    };

    return { S, customer, dataSourceId: dataSource.id, owner: created, remove, schema, sync };
  } catch (error) {
    await remove().catch(() => null);
    throw error;
  }
};
