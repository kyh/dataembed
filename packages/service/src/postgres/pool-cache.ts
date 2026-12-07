import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type { PostgresSslMode } from "@repo/contract/data-source/postgres-connection";
import { LRUCache } from "lru-cache";
import postgres from "postgres";

import type { HostTrust, ResolvedHost } from "./connect.ts";
import { resolveHost, tlsOptionsFor } from "./connect.ts";
import { assertBetween, connectionKindOf, validationError } from "./errors.ts";
import { DEADLINE_GRACE_MS } from "./limits.ts";

export interface SourceConnection {
  accessMode: AccessMode;
  ca: string | null;
  cacheKey: string;
  database: string;
  host: string;
  maxConnections: number;
  password: () => string;
  port: number;
  sslMode: PostgresSslMode;
  statementTimeoutMs: number;
  trust: HostTrust;
  username: string;
}

export type DataSourceSql = postgres.Sql;

const MAX_EXTERNAL_POOLS = 50;
const MAX_POOL_CONNECTIONS = 10;
const CONNECT_TIMEOUT_S = 8;
const SIDE_CONNECT_TIMEOUT_S = 2;
const IDLE_TIMEOUT_S = 10;
const MAX_LIFETIME_S = 300;
const KEEP_ALIVE_S = 60;
const CLOSE_TIMEOUT_S = 2;
const RESOLVE_TTL_MS = 5 * 60_000;
const APPLICATION_NAME = "dataembed";

const reconnectBackoff = (attempt: number) =>
  (0.5 + Math.random() / 2) * Math.min(3 ** attempt / 100, 20);

const requireText = (value: string, label: string) => {
  if (value.trim().length === 0) {
    throw validationError(`${label} is required.`);
  }

  return value;
};

type PoolSizing = "pool" | "side";

const poolSizeOf = (connection: SourceConnection) =>
  Math.min(Math.max(1, Math.trunc(connection.maxConnections)), MAX_POOL_CONNECTIONS);

const createSourceSql = (
  connection: SourceConnection,
  target: ResolvedHost,
  sizing: PoolSizing = "pool",
) => {
  assertBetween(connection.port, 1, 65_535, "Port");
  const side = sizing === "side";

  const options: postgres.Options<Record<string, never>> = {
    backoff: reconnectBackoff,
    connect_timeout: side ? SIDE_CONNECT_TIMEOUT_S : CONNECT_TIMEOUT_S,
    connection: { application_name: APPLICATION_NAME },
    database: requireText(connection.database, "Database"),
    debug: false,
    fetch_types: false,
    idle_timeout: IDLE_TIMEOUT_S,
    keep_alive: KEEP_ALIVE_S,
    max: side ? 1 : poolSizeOf(connection),
    max_lifetime: MAX_LIFETIME_S,
    onnotice: (notice) => {
      void notice;
    },
    // WARNING: `pass` stays a function, so an empty password never falls back to PGPASSWORD.
    pass: connection.password,
    prepare: false,
    publications: "alltables",
    ssl: tlsOptionsFor(connection.sslMode, target, connection.ca, connection.trust),
    user: requireText(connection.username, "User"),
  };

  return postgres(
    Object.assign(options, {
      host: [target.address],
      max_pipeline: 100,
      port: [connection.port],
      sslnegotiation: null,
    }),
  );
};

const drainSecondsOf = (connection: SourceConnection) =>
  Math.ceil((connection.statementTimeoutMs + DEADLINE_GRACE_MS) / 1000);

interface PoolEntry {
  checkedAt: number;
  drainS: number;
  ready: Promise<{ sql: DataSourceSql; target: ResolvedHost }>;
}

const endEntry = async (entry: PoolEntry, timeout: number) => {
  const ready = await entry.ready.catch(() => null);
  await ready?.sql.end({ timeout }).catch(() => null);
};

const pools = new LRUCache<string, PoolEntry>({
  dispose: (entry, _cacheKey, reason) => {
    if (reason === "evict") {
      void endEntry(entry, entry.drainS);
    }
  },
  max: MAX_EXTERNAL_POOLS,
});

const removeEntry = async (cacheKey: string, entry: PoolEntry, timeout = entry.drainS) => {
  if (pools.peek(cacheKey) === entry) {
    pools.delete(cacheKey);
  }

  await endEntry(entry, timeout);
};

const resolveTarget = async (connection: SourceConnection) =>
  await resolveHost(connection, { trust: connection.trust });

const openPool = async (connection: SourceConnection) => {
  const target = await resolveTarget(connection);

  return { sql: createSourceSql(connection, target), target };
};

const forgetOnFailure = async (cacheKey: string, entry: PoolEntry) => {
  try {
    await entry.ready;
  } catch {
    if (pools.peek(cacheKey) === entry) {
      pools.delete(cacheKey);
    }
  }
};

const openEntry = (connection: SourceConnection) => {
  const entry: PoolEntry = {
    checkedAt: Date.now(),
    drainS: drainSecondsOf(connection),
    ready: openPool(connection),
  };

  pools.set(connection.cacheKey, entry);
  void forgetOnFailure(connection.cacheKey, entry);

  return entry;
};

const revalidate = async (connection: SourceConnection, entry: PoolEntry) => {
  entry.checkedAt = Date.now();
  let moved: boolean;

  try {
    const [{ target }, fresh] = await Promise.all([entry.ready, resolveTarget(connection)]);
    moved = !fresh.addresses.includes(target.address);
  } catch (error) {
    moved = connectionKindOf(error) === "blocked_host";

    if (!moved) {
      console.warn(`[data-sources] couldn't check ${connection.host}'s address again`, error);
    }
  }

  if (moved) {
    await removeEntry(connection.cacheKey, entry);
  }
};

export const getSourcePool = async (connection: SourceConnection) => {
  const cached = pools.get(connection.cacheKey);

  if (cached && Date.now() - cached.checkedAt > RESOLVE_TTL_MS) {
    void revalidate(connection, cached);
  }

  const { sql } = await (cached ?? openEntry(connection)).ready;

  return sql;
};

export const evictSourcePool = async (cacheKey: string) => {
  const entry = pools.peek(cacheKey);

  if (entry) {
    await removeEntry(cacheKey, entry);
  }
};

export const closeSourcePools = async () => {
  const entries = [...pools.values()];
  pools.clear();
  await Promise.all(
    entries.map(async (entry) => {
      await endEntry(entry, CLOSE_TIMEOUT_S);
    }),
  );
};

const sideAddressOf = async (connection: SourceConnection) => {
  const entry = pools.peek(connection.cacheKey);

  if (entry) {
    const ready = await entry.ready.catch(() => null);

    if (ready) {
      return ready.target;
    }
  }

  return await resolveTarget(connection);
};

interface SideTurns {
  running: number;
  waiting: (() => void)[];
}

const sideTurns = new Map<string, SideTurns>();

const takeSideTurn = async (connection: SourceConnection) => {
  const turns = sideTurns.get(connection.cacheKey) ?? { running: 0, waiting: [] };

  sideTurns.set(connection.cacheKey, turns);

  if (turns.running < poolSizeOf(connection)) {
    turns.running += 1;
  } else {
    const turn = Promise.withResolvers<null>();

    turns.waiting.push(() => {
      turn.resolve(null);
    });
    await turn.promise;
  }

  return () => {
    const next = turns.waiting.shift();

    if (next !== undefined) {
      next();

      return;
    }

    turns.running -= 1;

    if (turns.running === 0) {
      sideTurns.delete(connection.cacheKey);
    }
  };
};

/**
 * For work that must not wait behind, or be lost with, the pool's connections. A source opens as
 * many of these at once as its pool holds, and the rest wait their turn: a dashboard's many queries
 * stay within a database's connection limit.
 */
export const withSideConnection = async <T>(
  connection: SourceConnection,
  work: (sql: DataSourceSql) => Promise<T>,
) => {
  const done = await takeSideTurn(connection);

  try {
    const sql = createSourceSql(connection, await sideAddressOf(connection), "side");

    try {
      return await work(sql);
    } finally {
      await sql.end({ timeout: 0 });
    }
  } finally {
    done();
  }
};
